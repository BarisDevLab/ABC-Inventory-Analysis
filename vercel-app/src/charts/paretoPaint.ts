import { COLORS } from '../ui/format';

const shades = [
  [COLORS.A, '#17449e', '#65aaff'],
  [COLORS.B, '#a35c00', '#ffdb65'],
  [COLORS.C, '#00788e', '#82f5ff'],
] as const;
const svgNamespace = 'http://www.w3.org/2000/svg';
let nextId = 0;

export function paintParetoBars(root: ParentNode, horizontal: boolean) {
  for (const layer of root.querySelectorAll<SVGGElement>('.barlayer')) {
    layer.querySelector('.pareto-gradients')?.remove();
    const document = layer.ownerDocument;
    const defs = document.createElementNS(svgNamespace, 'defs');
    defs.setAttribute('class', 'pareto-gradients');
    const ids = shades.map(([base, shadow, light]) => {
      const gradient = document.createElementNS(svgNamespace, 'linearGradient');
      const id = `pareto-fill-${nextId++}`;
      gradient.id = id;
      gradient.setAttribute('x2', horizontal ? '100%' : '0%');
      gradient.setAttribute('y2', horizontal ? '0%' : '100%');
      (horizontal ? [shadow, base, light] : [light, base, shadow]).forEach((color, index) => {
        const stop = document.createElementNS(svgNamespace, 'stop');
        stop.setAttribute('offset', ['0%', '30%', '100%'][index]);
        stop.setAttribute('stop-color', color);
        gradient.append(stop);
      });
      defs.append(gradient);
      return id;
    });
    layer.prepend(defs);
    for (const path of layer.querySelectorAll<SVGPathElement>('.point path')) {
      const fill = path.style.fill;
      const rgb = fill.match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/);
      const color = rgb ? '#' + rgb.slice(1).map(value => Number(value).toString(16).padStart(2, '0')).join('') : fill;
      const index = shades.findIndex(([base]) => base === color);
      const shade = index >= 0 ? index : Number(path.dataset.paretoShade);
      if (ids[shade]) {
        path.dataset.paretoShade = String(shade);
        path.style.fill = `url(#${ids[shade]})`;
      }
    }
  }
}

export async function rasterizePareto(svgUrl: string, horizontal: boolean, width: number, height: number) {
  const header = 'data:image/svg+xml,';
  if (!svgUrl.startsWith(header)) throw new Error('Unexpected Plotly SVG format');
  const svg = new DOMParser().parseFromString(decodeURIComponent(svgUrl.slice(header.length)), 'image/svg+xml');
  paintParetoBars(svg, horizontal);
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas unavailable');
    context.drawImage(image, 0, 0, width, height);
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}
