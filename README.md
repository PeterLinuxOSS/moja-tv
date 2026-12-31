# Peter TV

Neoficiálna appka pre televízory **Samsung (Tizen)**: živé vysielanie a archív televízie **TeatrO / flexiTV**.

> Súkromný projekt. Nie je od prevádzkovateľa služby a nemá s ním nič spoločné.
> Treba vlastné predplatné. Appka neobchádza ochranu obsahu ani prihlásenie.

![Zoznam kanálov](docs/kanaly.png)
![Archív s vyznačenou reklamou](docs/reklamy.png)

*Obrázky sú z testovacieho servera s vymyslenými programami.*

## Čo vie

| | |
|---|---|
| Živé vysielanie | vždy najlepší obraz; na slabej linke si TV vyberie sama |
| Archív | časová os, pretáčanie, pokračovanie tam, kde divák skončil |
| Výpadky | stream sa obnoví sám, bez zásahu diváka |
| Reklamy v archíve | pásma na časovej osi a tlačidlo na pretočenie (voliteľné, treba počítač doma) |

Pri staniciach, ktoré nedovoľujú pretáčať dopredu, platí ich obmedzenie aj tu.
Výnimkou je pretočenie celej reklamy.

## Ovládanie

| Tlačidlo | Čo robí |
|---|---|
| OK | naživo zoznam kanálov, v archíve pauza, počas reklamy ju pretočí |
| ◀ ▶ | pretáčanie, podržaním zrýchli |
| ▼ | v archíve ďalšie možnosti |
| CH + / − | ďalší kanál |
| Späť | skryje lištu → zoznam kanálov → ukončenie |

## Inštalácia

1. Na TV zapnúť **Developer Mode** a zadať IP adresu počítača.
2. Stiahnuť `PeterTV-<verzia>.wgt` z [Releases](../../releases).
3. Balík **podpísať vlastným certifikátom Samsung** pre danú TV (podľa jej DUID).
   Balík v Releases podpísaný nie je.
4. Nainštalovať:

```
tizen package -t wgt -s <profil> -- PeterTV-1.3.6.wgt
tizen install -n PeterTV-1.3.6.wgt -t <televízor>
```

Skúšané na jedinom televízore: Samsung Q90R (2019), Tizen 5.0.

## Zostavenie

```
python build.py
```

Stačí Python 3. Výsledok je v `build/`.

## Hľadanie reklám (voliteľné)

TV sama obraz čítať nevie, robí to malá služba na počítači doma.
Bez nej appka funguje, len bez pásiem reklám.

1. Na počítači s Linuxom: `python3`, `numpy`, `ffmpeg`, súbory z priečinka [`ads`](ads).
2. V `moja-tv-ads.service` nastaviť `ADS_BIND` na adresu počítača.
3. Pred zostavením vytvoriť `app/service/home.json`:

```json
{ "ads": { "host": "192.168.1.10", "port": 8112 } }
```

4. Zostaviť cez `python build.py --home`.

Služba nemá prihlásenie: patrí **iba do domácej siete**, nie na internet.
Appka jej posiela adresu nahrávky a denník: kanál, výpadky, chyby, rýchlosť a posledné stlačené tlačidlá.
Heslo, e-mail ani adresy streamov v denníku nie sú. Číta sa cez `journalctl -u moja-tv-ads | grep note:`.
Bez nastaveného počítača doma sa nič neposiela ani neukladá.

## Súkromie

- Heslo ostáva v úložisku appky na TV, ak divák nechá zapnuté zapamätanie. Nie je šifrované.
- Appka hovorí iba so servermi televízie a s počítačom doma, ak je nastavený.

## Vývoj

| Priečinok | Čo v ňom je |
|---|---|
| `app/js` | obrazovka, prehrávanie, obnova streamu |
| `app/service` | služba na TV: prihlásenie, kanály, archív |
| `ads` | hľadanie reklám |
| `test` | testy s vlastným testovacím serverom, bez účtu |

`node dev.cjs` spustí appku v počítači na <http://localhost:8390>.

Testy (treba `ffmpeg`, Playwright a Edge alebo Chrome):

```
node test/keeper.cjs
node test/log.cjs
PW=<cesta k playwright> BROWSER_EXE=<cesta k prehliadaču> node test/run.cjs
TV=1 PW=… BROWSER_EXE=… node test/fuzz.cjs 1,2,3
```

Kód beží na Chromium 63 a Node.js 4, preto je napísaný v staršom JavaScripte.
