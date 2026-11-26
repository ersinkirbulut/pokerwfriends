# Masa Poker

Davet linkiyle oynanan 2–6 kişilik No-Limit Texas Hold’em. Her oyuncu 1.000 sanal fişle başlar. Small blind 10, big blind 20 fiştir.

## Yerelde çalıştırma

Cloudflare CLI paketinin desteklediği bir Node.js sürümü kullanın (örneğin Node.js 24.22 veya üzeri bir 24.x sürümü).

```sh
npm ci
npm run dev
```

Terminalde gösterilen adresi açın ve bir oda oluşturun. Davet linkini ayrı bir tarayıcı profilinde veya gizli pencerede açarak ikinci oyuncu olarak katılın. İki oyuncu bağlandığında oda sahibi eli başlatabilir. Aynı tarayıcı profilinde sayfayı yenilemek mevcut koltuğa döndürür.

Hamle süresi 30 saniyedir. Süre dolduğunda oyuncu, mümkünse check yapar veya eli bırakır. Fişi biten oyuncu eller arasında tekrar 1.000 fiş alabilir. Koltuklar oda boyunca saklanır. Çevrimdışı oyuncular yeni ellere dahil edilmez.

## Doğrulama

```sh
npm test
npm run build
```

Cloudflare hesabına bağlandıktan sonra dağıtım için `npx cf deploy` çalıştırın. Geliştirme sunucusundaki odalar yerel SQLite verisinde kalır. Yayındaki Worker kendi oda verisini tutar.

## Yapı

- `src/poker.mjs` bahis turlarını, el sıralamasını ve pot dağıtımını yönetir.
- `src/worker.mjs` davetleri, oturumları ve WebSocket bağlantılarını yönetir. Her oda bir SQLite tabanlı Durable Object kullanır.
- `src/client.mjs` her oyuncuya gönderilen masa durumunu ekrana yansıtır.
