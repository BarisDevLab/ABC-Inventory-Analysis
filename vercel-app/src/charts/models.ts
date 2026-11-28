import type { Data, Layout, LayoutAxis } from 'plotly.js';
import type { Analysis, AnalysisRow, Group } from '../core/abc';
import { COLORS, detail, escapeHtml, number, percent } from '../ui/format';
import type { Language, Theme } from '../ui/locale';

export function visibleRows(analysis: Analysis, groups: readonly Group[], first: number, last: number): AnalysisRow[] {
  return analysis.rows.slice(first - 1, last).filter(row => groups.includes(row.group));
}

const dark = {
  surface: '#0D121B', text: '#f4f7fc', muted: '#bfcbdd',
  grid: '#283344', axis: '#687991', hover: '#111b2a', hoverEdge: '#679fff',
  highlight: '#ff3478', edges: { A: '#6da3ff', B: '#ffd26a', C: '#79f0ff' },
};
const light = {
  surface: '#ffffff', text: '#181b23', muted: '#50555f',
  grid: '#e1e2e6', axis: '#898f9a', hover: '#ffffff', hoverEdge: '#5474ae',
  highlight: '#c01955', edges: { A: '#1b57be', B: '#946300', C: '#007a8c' },
};

export function chartStyle(language: Language, theme: Theme) {
  const palette = theme === 'dark' ? dark : light;
  const t = (tr: string, en: string) => language === 'en' ? en : tr;
  const fmt = (value: number) => detail(value, language);
  const axis: Partial<LayoutAxis> = {
    automargin: true, showline: true, linecolor: palette.axis, tickcolor: palette.axis,
    ticks: 'outside', ticklen: 4, tickfont: { color: palette.muted, size: 12 },
    gridcolor: palette.grid, zerolinecolor: palette.axis,
  };
  const layout: Partial<Layout> = {
    paper_bgcolor: palette.surface, plot_bgcolor: palette.surface,
    font: { family: 'Geist, system-ui, sans-serif', color: palette.text, size: 12 },
    separators: language === 'en' ? '.,' : ',.',
    hoverlabel: {
      align: 'left', bgcolor: palette.hover, bordercolor: palette.hoverEdge,
      font: { color: palette.text, size: 13, family: 'Geist, system-ui, sans-serif' },
      namelength: -1,
    },
  };
  return { palette, layout, axis, t, fmt };
}

export type ParetoView = 'market' | 'signal' | 'rank';

export function paretoModel(
  rows: readonly AnalysisRow[], targets: Analysis['targets'], compact: boolean,
  mode: 'zoom' | 'pan', revision: number, language: Language = 'tr', theme: Theme = 'light', view?: ParetoView, plotWidth = 760,
): { data: Data[]; layout: Partial<Layout> } {
  const { palette, layout, axis, t, fmt } = chartStyle(language, theme);
  const darkTheme = theme === 'dark';
  const canvas = darkTheme ? (view ? '#080a0e' : '#090c12') : '#ffffff';
  const grid = darkTheme ? '#202733' : '#e9edf2';
  const highlight = darkTheme ? '#ff478a' : '#c91859';
  const paretoLayout: Partial<Layout> & { barcornerradius: number } = {
    ...layout, paper_bgcolor: canvas, plot_bgcolor: canvas, barcornerradius: 5,
    hoverlabel: {
      ...layout.hoverlabel, bgcolor: darkTheme ? '#171e29' : '#ffffff',
      bordercolor: darkTheme ? '#46556b' : '#bdc8d6',
    },
  };
  const paretoAxis = { ...axis, showline: false, ticks: '' as const };
  const x = rows.map((_, index) => index);
  const maximum = rows[0]?.value ?? 0;
  const custom = rows.map(row => [
    escapeHtml(row.product), row.group, fmt(row.value), fmt(row.share), fmt(row.cumulative), fmt(row.quantity), fmt(row.price),
  ]);
  const hover = view ? [
    '<b>%{customdata[0]}</b>  /  %{customdata[1]}',
    '<b>%{customdata[2]} TL</b>  ·  ' + t('Yıllık değer', 'Annual value'),
    '%{customdata[3]}%  ·  ' + t('Değer payı', 'Value share') + '     %{customdata[4]}%  ·  ' + t('Kümülatif', 'Cumulative'),
    t('Yıllık tüketim miktarı', 'Annual usage') + '  %{customdata[5]}  ·  ' + t('Birim fiyat', 'Unit price') + '  %{customdata[6]} TL<extra></extra>',
  ].join('<br>') : [
    '<b>%{customdata[0]}</b> · ' + t('Grup', 'Group') + ' %{customdata[1]}',
    t('Yıllık tüketim miktarı', 'Annual usage') + ': %{customdata[5]}',
    t('Birim fiyat', 'Unit price') + ': %{customdata[6]} TL',
    t('Yıllık değer', 'Annual value') + ': <b>%{customdata[2]} TL</b>',
    t('Değer payı', 'Value share') + ': %{customdata[3]}%',
    t('Kümülatif pay', 'Cumulative share') + ': %{customdata[4]}%<extra></extra>',
  ].join('<br>');
  const upper = maximum === 0 ? 1 : Number.isFinite(maximum * 1.15) ? maximum * 1.15 : maximum;
  // Multiplying by the fraction avoids premature underflow for subnormal values.
  const ticks = [...new Set(Array.from({ length: 6 }, (_, index) => (maximum || 1) * (index / 5)))];
  const scale = compact && maximum >= 1000 ? 1000 : 1;
  const interval = Math.max(1, Math.ceil(rows.length / (compact ? 4 : 8)));
  const shown = x.filter(index => index % interval === 0);
  const lineColor = highlight;
  const percentageTicks = [0, 20, 40, 60, 80, 100];
  const model: { data: Data[]; layout: Partial<Layout> } = {
    data: [
      { type: 'bar', x, y: rows.map(row => row.value), name: t('Yıllık değer', 'Annual value'), width: .62,
        marker: {
          color: rows.map(row => COLORS[row.group]),
          line: { color: rows.map(row => palette.edges[row.group]), width: !darkTheme && rows.length <= 80 ? .7 : 0 },
        }, customdata: custom, hovertemplate: hover },
      { type: 'scatter', x, y: rows.map(row => row.cumulative), yaxis: 'y2', name: t('Kümülatif pay', 'Cumulative share'),
        mode: rows.length <= 35 ? 'lines+markers' : 'lines', line: { color: lineColor, width: 2.6 },
        marker: { size: 7, color: canvas, line: { color: lineColor, width: 2 } }, customdata: custom, hovertemplate: hover },
      ...[
        { threshold: targets.a, label: 'A/B', color: palette.edges.B },
        { threshold: targets.a + targets.b, label: 'B/C', color: palette.edges.C },
      ].map(({ threshold, label, color }) => ({
        type: 'scatter' as const, x: [-.5, rows.length - .5], y: [threshold, threshold],
        yaxis: 'y2', mode: 'lines' as const, line: { color, width: 1, dash: 'dot' as const },
        name: `${label} · ${percent(threshold, language, Number.isInteger(threshold) ? 0 : 2)}`, hoverinfo: 'skip' as const,
      })),
    ],
    layout: { ...paretoLayout, height: compact ? 440 : 460, dragmode: mode, hovermode: 'closest',
      uirevision: String(revision), margin: { l: compact ? 45 : 82, r: compact ? 39 : 69, t: 58, b: compact ? 110 : 82 },
      legend: { orientation: 'h', x: 0, y: compact ? -.28 : 1.04, yanchor: 'bottom', font: { size: compact ? 10 : 12 } },
      xaxis: { ...paretoAxis, range: [-.6, rows.length - .4], tickmode: 'array', tickvals: shown,
        ticktext: shown.map(index => {
          const name = Array.from(rows[index].product);
          const limit = compact ? 10 : 17;
          return escapeHtml(name.length > limit ? name.slice(0, limit).join('') + '…' : name.join(''));
        }), tickangle: compact ? -35 : -25, showgrid: false, automargin: true,
        title: compact ? undefined : { text: t('Ürünler · Azalan yıllık değer', 'Products · Descending annual value') } },
      yaxis: { ...paretoAxis, range: [0, upper], tickmode: 'array', tickvals: ticks,
        ticktext: ticks.map(value => fmt(value / scale)), gridcolor: grid, zerolinecolor: grid,
        title: { text: scale === 1000 ? t('Bin TL', 'Thousands of TL') : compact ? 'TL' : t('Yıllık değer (TL)', 'Annual value (TL)') },
        automargin: true },
      yaxis2: { ...paretoAxis, overlaying: 'y', side: 'right', range: [0, 100], tickmode: 'array', tickvals: percentageTicks,
        ticktext: percentageTicks.map(value => percent(value, language, 0)), showgrid: false,
        title: compact ? undefined : { text: t('Kümülatif pay (%)', 'Cumulative share (%)') }, automargin: true },
    },
  };
  if (!view) return model;

  const plot = model.layout;
  const rank = view === 'rank';
  const split = view === 'signal';
  const plotArea = Math.max(100, plotWidth - (rank ? 184 : 144));
  const names = rows.map(row => Array.from(row.product));
  const longest = names.reduce((length, name) => Math.max(length, name.length), 0);
  const labelWidth = Math.max(44, Math.min(185, longest * 6 + 12));
  const slots = rank ? (compact ? 10 : 13) : Math.max(1, Math.floor(plotArea / labelWidth));
  const stride = Math.max(1, Math.ceil(rows.length / slots));
  const ranks = x.filter(index => index % stride === 0);
  const nameLimit = rank ? Math.max(14, Math.min(30, Math.floor(plotWidth * .22 / 6)))
    : Math.max(8, Math.floor(plotArea / Math.max(1, ranks.length) / 6) - 1);
  const tickNames = ranks.map(index => {
    const name = names[index];
    return escapeHtml(name.length > nameLimit ? name.slice(0, nameLimit - 1).join('') + '…' : name.join(''));
  });
  const valueSlots = rank ? slots : Math.max(1, Math.floor(plotArea / 66));
  const valueStride = Math.max(1, Math.ceil(rows.length / valueSlots));
  const valueUnit = scale === 1000 ? t('Bin TL', 'Thousands of TL') : 'TL';
  const valueTitle = t('Yıllık tüketim değeri', 'Annual usage value') + ' · ' + valueUnit;
  const valueFormat = new Intl.NumberFormat(language, { notation: 'compact', compactDisplay: 'long', maximumFractionDigits: 1 });
  const values = rows.map(row => row.value);
  const shares = rows.map(row => row.cumulative);
  const [bars, line, ...thresholds] = model.data;
  Object.assign(bars, {
    width: rank ? .58 : split ? .76 : .54,
    text: values.map((value, index) => index % valueStride === 0
      ? (value >= 1000 ? valueFormat.format(value) : fmt(value)) : ''),
    textposition: 'outside', textfont: { size: 12, color: palette.text },
  });
  Object.assign(line, {
    line: { color: highlight, width: split ? 3 : 3.2, shape: split ? 'hv' : 'linear' },
    marker: { color: highlight, size: split ? 6 : 9, symbol: split ? 'square' : 'diamond',
      line: { color: canvas, width: 1.5 } },
  });
  Object.assign(plot, {
    showlegend: false,
    margin: { l: rank ? Math.max(120, nameLimit * 6 + 12) : compact ? 60 : 82, r: compact ? 45 : 63, t: split ? 20 : 37, b: split ? 62 : 64 },
    hoverlabel: { ...paretoLayout.hoverlabel, font: { ...layout.hoverlabel?.font, size: 13 },
      bgcolor: darkTheme ? '#111823' : '#ffffff' },
    annotations: [
      { xref: 'paper', yref: 'paper', x: 0, y: split ? .967 : 1, yshift: split ? 0 : 22, xanchor: 'left', showarrow: false,
        text: '<b>' + (split ? t('Kümülatif pay', 'Cumulative share') : valueTitle) + '</b>',
        font: { color: split ? highlight : palette.text, size: 12 } },
      ...(!split ? [{ xref: 'paper', yref: 'paper', x: 1, y: 1, yshift: 22, xanchor: 'right', showarrow: false,
        text: '<b>' + t('Kümülatif pay', 'Cumulative share') + '</b>', font: { color: highlight, size: 12 } }] : [
        { xref: 'paper', yref: 'paper', x: 0, y: .515, xanchor: 'left', showarrow: false,
          text: '<b>' + valueTitle + '</b>', font: { color: palette.text, size: 12 } },
      ]),
    ],
    height: split ? (compact ? 422 : 492) : (compact ? 350 : 398),
  });
  Object.assign(plot.yaxis!, { title: split || rank ? undefined : { text: valueUnit } });
  Object.assign(plot.yaxis2!, { title: undefined });
  Object.assign(plot.xaxis!, { tickvals: ranks, ticktext: tickNames, tickangle: 0, showspikes: true, spikemode: 'across', spikesnap: 'hovered data',
    spikethickness: 1, spikedash: 'dot', spikecolor: palette.axis });
  if (split) {
    // Keep one shared Plotly x-axis so both widget surfaces use the same
    // pixel transform during drag, pan, scroll and PNG export.
    const widgetFill = darkTheme ? '#0d121b' : '#f7f9fc';
    const widgetEdge = darkTheme ? '#293346' : '#dbe3ee';
    const percentageLabels = [0, 50, 100].map(value => percent(value, language, 0));
    const valueLabels = ticks.map(value => {
      const tick = fmt(value / scale);
      if (tick.length <= 14) return tick;
      const exponential = (value / scale).toExponential(2);
      return language === 'tr' ? exponential.replace('.', ',') : exponential;
    });
    const longestTick = Math.max(...[...valueLabels, ...percentageLabels].map(label => label.length));
    // A conservative per-character budget for the numeric tick font leaves
    // clearance on both sides of the labels at the native size and in SVG/PNG.
    const widgetWidth = Math.max(120, plotWidth - 40);
    const tickGutter = Math.min(.42, (22 + longestTick * 8) / widgetWidth);
    plot.margin = { ...plot.margin, l: 20, r: 20 };
    plot.shapes = [[.565, 1], [-.08, .545]].map(([y0, y1]) => ({
      type: 'rect', xref: 'paper', yref: 'paper', x0: 0, x1: 1, y0, y1,
      layer: 'below', fillcolor: widgetFill, line: { color: widgetEdge, width: 1 },
    }));
    plot.annotations = plot.annotations?.map(heading => ({ ...heading, xshift: 14 }));
    Object.assign(plot.yaxis!, { domain: [.025, .437], ticktext: valueLabels });
    Object.assign(plot.yaxis2!, {
      anchor: 'x', overlaying: undefined, domain: [.61, .9], side: 'left',
      tickvals: [0, 50, 100], ticktext: percentageLabels,
      showgrid: true, gridcolor: grid, zeroline: false,
    });
    // Rank zero is a product coordinate. Plotly's default x-axis zeroline
    // crosses that first bar even while idle, independently of hover spikes.
    Object.assign(plot.xaxis!, { anchor: 'y', domain: [tickGutter, 1 - 16 / widgetWidth],
      title: undefined, zeroline: false });
    Object.assign(line, { fill: 'tozeroy', fillcolor: darkTheme ? 'rgba(255,71,138,.13)' : 'rgba(201,24,89,.10)' });
  }
  if (rank) {
    Object.assign(bars, { orientation: 'h', x: values, y: x });
    Object.assign(line, { x: shares, y: x, xaxis: 'x2', yaxis: 'y' });
    thresholds.forEach((trace, index) => {
      const threshold = index ? targets.a + targets.b : targets.a;
      Object.assign(trace, { x: [threshold, threshold], y: [-.5, rows.length - .5], xaxis: 'x2', yaxis: 'y' });
    });
    plot.xaxis = { ...paretoAxis, domain: [0, .59], range: [0, upper], gridcolor: grid,
      tickmode: 'array', tickvals: ticks.filter((_, index) => index % 2 === 0 || index === ticks.length - 1),
      ticktext: ticks.filter((_, index) => index % 2 === 0 || index === ticks.length - 1).map(value => fmt(value / scale)),
      title: { text: valueUnit } };
    plot.xaxis2 = { ...paretoAxis, domain: [.67, 1], anchor: 'y', range: [0, 100],
      tickvals: [0, 50, 100], ticktext: [0, 50, 100].map(value => percent(value, language, 0)),
      gridcolor: grid, title: { text: t('Kümülatif pay', 'Cumulative share') } };
    plot.yaxis = { ...paretoAxis, range: [rows.length - .4, -.6], showgrid: true, gridcolor: grid,
      tickmode: 'array', tickvals: ranks, ticktext: tickNames };
    delete plot.yaxis2;
  }
  return model;
}

export function distributionModel(analysis: Analysis, language: Language = 'tr', theme: Theme = 'light'): { data: Data[]; layout: Partial<Layout> } {
  const { palette, layout, t, fmt } = chartStyle(language, theme);
  return {
    data: [{ type: 'pie', labels: analysis.summary.map(group => group.group),
      values: analysis.summary.map(group => group.value), hole: .70, sort: false, direction: 'clockwise', rotation: 90,
      marker: { colors: analysis.summary.map(group => COLORS[group.group]), line: { color: palette.surface, width: 2 } },
      textinfo: 'none',
      customdata: analysis.summary.map(group => [fmt(group.value), number(group.count, 0, language), fmt(group.share)]),
      hovertemplate: '<b>' + t('Grup', 'Group') + ' %{label}</b><br>' + t('Yıllık değer', 'Annual value') + ': %{customdata[0]} TL<br>' +
        t('Ürün sayısı', 'Products') + ': %{customdata[1]}<br>' + t('Değer payı', 'Value share') + ': %{customdata[2]}%<extra></extra>',
    }],
    layout: { ...layout, height: 290, showlegend: false, margin: { l: 8, r: 8, t: 12, b: 12 },
      annotations: [{ text: `<b>${number(analysis.rows.length, 0, language)}</b><br><span style="font-size:12px">${t('toplam ürün', 'total products')}</span>`,
        x: .5, y: .5, showarrow: false, font: { size: 29, color: palette.text } }],
    },
  };
}

export const PARETO_WINDOW_SIZE = 500;
