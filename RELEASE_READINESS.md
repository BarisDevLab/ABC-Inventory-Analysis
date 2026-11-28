# Sürüm ve lisans değerlendirmesi

## Sürüm kararı

İlk kararlı sürüm `v1.0.0` Git etiketi ve GitHub Release olarak yayımlandı. Pareto grafiğindeki yeni görünüm seçenekleri mevcut analiz sözleşmeleriyle uyumlu olduğundan, SemVer minör sürümü `v1.1.0` hazırlandı. npm paket sürümü ve kilit dosyasındaki iki kök sürüm alanı `1.1.0` ile eşleşir. JSON analiz paketinin biçim sürümü `1` olarak kaldı. [Semantic Versioning 2.0.0](https://semver.org/) · [v1.0.0](https://github.com/BarisDevLab/ABC-Inventory-Analysis/releases/tag/v1.0.0)

## Proje lisansı

Depo sahibinin v1.0.0 için kararı, projenin özgün kaynak koduna, dokümantasyonuna ve marka varlıklarına genel bir açık kaynak lisansı vermemektir. Bu içerik üzerindeki mevcut telif hakları saklıdır. Depo herkese açıktır ve npm paketi özel olarak işaretlidir.

Üçüncü taraf bileşenler kendi lisanslarına tabidir. Proje hakkındaki bu karar, üçüncü taraf lisanslarının verdiği hakları ve getirdiği yükümlülükleri etkilemez.

## Üçüncü taraf bileşenler

- React, React DOM, Scheduler, Plotly ve ExcelJS MIT olarak dağıtılıyor. React ailesi ve Plotly’nin lisans metinleri dağıtımın statik bildirimlerine eklendi. ExcelJS ve içindeki bağımlılıkların bildirimleri mevcut derleme çıktısından, Geist bildirimi mevcut OFL dosyasından geliyor.
- npm kilit grafiği kurulan paketlerin envanteridir. Tarayıcıya giren bileşenler için Vite üretim çıktısı ve yeniden paketlenen ExcelJS’in girdi grafiği incelendi. JSZip’in MIT veya GPL-3.0-or-later seçeneklerinden MIT koşullarıyla dağıtımı mümkündür. pako’nun MIT ve Zlib bildirimleri gözetilir. Paket metadata’sında lisansı belirtilmeyen `buffers` için kurulu arşivde ayrı bir lisans dosyası bulunamadı. Bu paket ExcelJS tarayıcı paketinin girdi grafiğinde yer almıyor. npm kurulum ağacının tamamı ayrıca dağıtılacaksa bu paketin lisans kaynağı doğrulanmalı.
- Hazır Plotly dağıtımının gömülü üçüncü taraf bileşenleri npm kilidinde tek tek görünmez. Mevcut dağıtımın içerdiği bildirimler korunuyor. Üretim ağacına ilişkin bu inceleme, tüm gömülü bileşenlerin ayrı bir hukuk onayı yerine geçmez.

[Uygulama çalışma zamanı bildirimleri](vercel-app/public/third-party/APP-NOTICES.txt) · [ExcelJS bildirimleri](vercel-app/public/third-party/ExcelJS-NOTICES.txt) · [Geist OFL](vercel-app/public/fonts/geist-LICENSE.txt)

## Yayın öncesi durum

Sürüm notları [CHANGELOG.md](CHANGELOG.md) dosyasında. Bu çalışma etiketi, GitHub Release’i veya canlı dağıtımı yayımlamaz. Proje lisans durumu ve üçüncü taraf bildirimleri her iki README’de belgelenmiştir.
