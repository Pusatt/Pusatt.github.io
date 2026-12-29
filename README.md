# QRKLY web sitesi

Bu repo **https://pusatt.github.io/** adresindeki sitedir. Aşağısı, siteyi ilk kez gören bir insan ya da yapay zekâ rahatça düzeltebilsin diye yazıldı.

## Site neden var?

QRKLY, Türkiye'den Pusat'ın oyunlarını ve uygulamalarını Google Play'de yayınladığı geliştirici adıdır (eski adı FCSTR). Projelerin ortak bir konusu yok, hepsi kişisel proje. Site üç işe yarar:

1. **Vitrin.** [Google Play'deki geliştirici sayfasına](https://play.google.com/store/apps/dev?id=5249058087918430944) web sitesi olarak yazılır. Gelen kişi projeleri görür, sayfada birer parçasını dener, mağazaya geçer.
2. **Gizlilik politikaları.** Google Play uygulamalardan herkese açık bir gizlilik sayfası ister. Bazıları bu repoda durur.
3. **İletişim.** Adres: qrklyy@gmail.com

## Dokunmadan önce bilinmesi gerekenler

- **Gizlilik sayfalarının adı ve yeri değişmez:** `qrkly_privacy.html`, `masabasi-privacy.html`, `kronomayin-privacy.html`. Google Play bu adreslere bağlanır. Metinleri uygulamanın gerçekte ne yaptığını anlatır, Pusat istemeden değiştirilmez.
- **İki dil, iki dosya:** İngilizce `index.html`, Türkçe `tr/index.html`. Birinde yapılan değişiklik ötekinde de yapılır. Türkçe sayfadaki yollar `../` ile başlar.
- **`main` dalı canlı sitedir.** GitHub Pages `main`'e giren her şeyi bir iki dakikada yayınlar.
- **Derleme adımı yok.** Düz HTML, CSS ve JavaScript. Dosyayı değiştirmek yeter.
- **Dışarıdan hiçbir şey yüklenmez.** Yazı tipleri, resimler ve kod bu repodadır. Sayfanın altında "çerez ve takip yok" yazar, bu doğru kalmalı: analiz kodu ya da dış yazı tipi eklenmez.
- **Oyunların sürprizi anlatılmaz.** Qrkly'nin hikâyesindeki gelişmeler sitede yazmaz.

## Dosyalar

| Yol | Ne |
|---|---|
| `index.html`, `tr/index.html` | Sayfanın kendisi, İngilizce ve Türkçe |
| `assets/site.css` | Bütün görünüm. Her projenin bölümü kendi başlığı altında |
| `assets/site.js` | Sayfada denenen parçalar. Yazılar burada değil, HTML'deki `data-…` özelliklerinde durur; iki dil aynı dosyayı kullanır |
| `assets/img/` | Logo, uygulama simgeleri, oyun görselleri, `share.jpg` (bağlantı paylaşılınca çıkan resim) |
| `assets/fonts/` | Outfit (site) ve Alegreya (yalnızca Qrkly bölümü), lisanslarıyla |
| `*privacy.html` | Gizlilik politikaları |
| `404.html` | Yanlış adrese gelenler için |
| `sitemap.xml`, `robots.txt` | Arama motorları için |
| `.nojekyll` | GitHub'a dosyaları olduğu gibi yayınlamasını söyler, silinmez |

## Sayfada ne var?

Açılışta yalnızca logo ve dört uygulama simgesi var. Sonra her proje kendi renkleri ve kendi düğmeleriyle ayrı bir bölüm, içinde de o projeden denenebilen bir parça:

| Bölüm | Google Play | Denenen parça |
|---|---|---|
| `#qrkly` | Henüz yok (`com.qrkly`), [tarayıcıda oynanıyor](https://qrkly-30b03.web.app/) | Arkada oyunun kendi haritasında dönen savaş (`qrkly-battle.mp4`, sessiz; yalnızca ekrandayken yüklenir ve oynar, köşesindeki düğmeyle durur) |
| `#fcs-timer` | `com.pusat.fcstrcubetimer` | Çalışan zamanlayıcı: basılı tut, bırak, dokun. Boşluk tuşuyla da olur |
| `#alpus` | `com.wordbattle.word_battle`, [tarayıcıda da var](https://alpusturkce.web.app/) | Bir harfi eksik kelime bulmacası, cevabı ÇİÇEK |
| `#chroma-bastion` | `com.fcstr.chromabastion` | Dokununca rengi geri gelen dört kale |

En altta e-posta adresi, [Birlikte Dinle](https://pusatt.github.io/music/) (kendi reposu var: `Pusatt/music`), Pusat'ın LinkedIn sayfası ve gizlilik politikaları durur.

Açılış ekrandan çıkınca simgeler küçük bir şerit olur (`.dock`) ve hangi projede olunduğunu gösterir: geniş ekranda sağ kenarda sürekli, telefonda yalnızca yukarı kaydırınca. Şeridi `site.js` açılıştaki `.shelf` listesinden kurar, ayrıca yazılmaz.

Türkçe tarayıcı `/` adresinden `/tr/` adresine yönlenir. Biri dili elle seçerse seçimi hatırlanır (`localStorage`, `lang`) ve öteki dilde aynı projeden devam eder.

## Görünüm

- Logo taç takmış bir q ile başlar. "qrkly" yazısı yazı tipi değil, çizimdir. Sayfa açılınca taç q'nun üstüne düşer, logoya dokununca yeniden düşer.
- Marka renkleri: mavi `#4C7DFF`, mor `#7A3DFF`, orkide `#C04DFF`, zemin `#08060F`, açık yazı `#F4F1FF`, soluk yazı `#A59FC0`.
- Bu renkler açılışta ve en altta kullanılır. Proje bölümleri uygulamanın kendi görünümünü taşır, markaya benzetilmez.
- Yazılar kısa ve sade. Pusat açılışta tanıtım yazısı ve "Google Play'de olmayanlar" bölümü istemedi, ikisi de kaldırıldı; geri eklenmez.

## Sık gereken işler

**Qrkly Google Play'de yayınlanınca:** İki sayfada da `#qrkly` bölümüne mağaza düğmesi eklenir (`https://play.google.com/store/apps/details?id=com.qrkly`) ve "Yakında Google Play'de" / "Coming to Google Play" yazısı düzeltilir.

**Yeni uygulama eklemek:**
1. Simgeyi 256×256 WebP olarak `assets/img/icon-….webp` adıyla koy.
2. İki sayfada da açılıştaki `.shelf` listesine (adı ve iki kelimelik türüyle) ve `<main>` içine yeni bir `<section>` ekle.
3. Rengini ve düğmesini `site.css` içinde kendi başlığı altında yaz. Simge sırası dört sütunludur (`.shelf`), beşincide bunu da ayarla.
4. İki sayfanın başındaki `description` yazılarına adını ekle.
5. Gizlilik sayfası varsa en alttaki listeye bağla.

**FCS Timer ve ALPUS'un gizlilik politikaları** alttaki listede yok, çünkü metinleri bu repoda değil. Buraya taşınırlarsa listeye ve `sitemap.xml` dosyasına eklenir, Play Console'daki bağlantıları da güncellenir.

## Değişikliği denemek

```sh
python3 -m http.server 8000
```

`http://localhost:8000/` ve `http://localhost:8000/tr/` adreslerini aç. En az şunlara bak: telefon genişliği (360 piksel) ve bilgisayar, iki dil, zamanlayıcı, bulmaca, kaleler ve yana kaymanın olmaması.
