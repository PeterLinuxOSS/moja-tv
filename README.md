<img src="docs/logo.svg" width="96" alt="">

# Moja TV

Neoficiálna appka pre televízory **Samsung (Tizen)**: živé vysielanie a archív televízie **TeatrO / flexiTV**.

> Neoficiálny súkromný projekt. Nie je od prevádzkovateľa služby a nemá s ním nič spoločné.
> Treba vlastné predplatné. Appka neobchádza ochranu obsahu ani prihlásenie.

**In English:** an unofficial Samsung TV (Tizen) client for your own TeatrO / flexiTV subscription in Slovakia and Czechia, and a
Home Assistant integration (`moja_tv`) that shows the TV as a media player: channel, pause, seeking, skipping a commercial break.
To set it up, search for **Moja TV** in HACS, download it and restart Home Assistant. Then switch on *Nastavenia → Home Assistant* in the TV app, add **Moja TV** in Home Assistant and type the address and
the code shown on the TV. The two talk directly over the home network.

![Zoznam kanálov](docs/kanaly.png)
![Archív s vyznačenou reklamou](docs/reklamy.png)
![Nastavenia](docs/nastavenia.png)
![Ovládanie](docs/ovladanie.png)
![Prihlásenie telefónom](docs/prihlasenie.png)

*Obrázky sú z testovacieho servera s vymyslenými programami.*

## Čo vie

| | |
|---|---|
| Živé vysielanie | vždy najlepší obraz; na slabej linke si TV vyberie sama |
| Archív | časová os, pretáčanie, pokračovanie tam, kde divák skončil |
| Menu | obraz beží ďalej v okne; nastavenia, prehľad tlačidiel, informácie o appke |
| Výpadky | stream sa obnoví sám, bez zásahu diváka |
| Home Assistant | televízor ako prehrávač: kanál, pauza, archív, reklamy (voliteľné) |
| Reklamy v archíve | pásma na časovej osi a tlačidlo na pretočenie; zo spoločného servera, alebo ich nájde sám televízor |

Pretáčať sa dá dopredu aj dozadu na všetkých staniciach, aj v nových nahrávkach.

## Prihlásenie

Na obrazovke prihlásenia je QR kód. Telefón cez neho otvorí stránku **priamo z televízora**, e-mail a heslo sa píšu v telefóne.
Funguje iba v domácej sieti a iba kým je prihlásenie otvorené. Údaje sú šifrované kľúčom, ktorý je len v QR kóde.
Dá sa prihlásiť aj ovládačom.

## Ovládanie

| Tlačidlo | Čo robí |
|---|---|
| OK | ukáže možnosti, druhé OK urobí to zvýraznené; počas reklamy ju pretočí |
| ◀ ▶ | posun v čase, podržaním zrýchli; tesne za vysielaním ▶ vráti naživo |
| ▲ ▼ | lišta s časom a možnosťami |
| CH + / − | iný kanál |
| Zelené | naživo |
| ◀ dvakrát v zozname kanálov | nastavenia |
| Späť | skryje lištu → zoznam kanálov → ukončenie |

Reklama, ktorá ešte beží naživo, sa pretočiť nedá. Appka vtedy ponúkne prechod naživo.

## Inštalácia

**Inštalátor:** [pre Android](https://github.com/PeterLinuxOSS/moja-tv-installer/releases/download/v0.2.1/MojaTV.apk), [pre Windows](https://github.com/PeterLinuxOSS/moja-tv-installer/releases/download/v0.2.1/MojaTV-Instalator.exe) (skúšobná verzia, [zdrojový kód](https://github.com/PeterLinuxOSS/moja-tv-installer))

**Najjednoduchšie, z mobilu alebo počítača:** [obrázkový návod](https://peterlinuxoss.github.io/moja-tv/) krok za krokom, aj na tlač: [z počítača](docs/navod.pdf), [z mobilu](docs/navod-mobil.pdf).

Najnovšia appka: [MojaTV.wgt](https://github.com/PeterLinuxOSS/moja-tv/releases/latest/download/MojaTV.wgt)

Pre skúsených, cez Tizen Studio:

1. Na TV zapnúť **Developer Mode** a zadať IP adresu počítača.
2. Stiahnuť `MojaTV-<verzia>.wgt` z [Releases](../../releases).
3. Balík **podpísať vlastným certifikátom Samsung** pre danú TV (podľa jej DUID).
   Balík v Releases podpísaný nie je.
4. Nainštalovať:

```
tizen package -t wgt -s <profil> -- MojaTV-1.9.8.wgt
tizen install -n MojaTV-1.9.8.wgt -t <televízor>
```

Skúšané na jedinom televízore: Samsung Q90R (2019), Tizen 5.0.

## Home Assistant (voliteľné)

Home Assistant hovorí priamo s televízorom v domácej sieti, nič ďalšie netreba.

![Kód pre Home Assistant](docs/home-assistant.png)

1. V **HACS** vyhľadať **Moja TV** → stiahnuť → Home Assistant reštartovať.

   [![Otvoriť v HACS](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=PeterLinuxOSS&repository=moja-tv&category=integration)

   Bez HACS: priečinok [`custom_components/moja_tv`](custom_components/moja_tv) skopírovať do `config/custom_components` a Home Assistant reštartovať.
2. V appke: **Nastavenia → Home Assistant → Zapnutý**. Vpravo sa ukáže adresa a kód.
3. V Home Assistante: **Nastavenia → Zariadenia a služby → Pridať integráciu → Moja TV**, napísať adresu a kód.

| Entita | Čo vie |
|---|---|
| Prehrávač | kanál podľa mena, čísla alebo loga, pauza, posun, zapnúť a vypnúť appku |
| Tlačidlá | pretočiť reklamu, naživo, od začiatku, ďalší program |
| Reklama | zapnuté, kým v archíve ide reklama; naživo sa to nevie |
| Obraz | výška obrazu |

Vypnutá appka sa pri zapnutí alebo pri výbere kanála sama otvorí.

Spojenie je na začiatku **vypnuté**. Kód platí, kým je na obrazovke, a ešte päť minút potom. Po piatich zlých pokusoch sa zmení.
Každý príkaz je podpísaný kľúčom, ktorý po sieti nikdy nejde. To, čo sa práve pozerá, šifrované nie je.

## Zostavenie

```
python build.py
```

Stačí Python 3. Výsledok je v `build/`.

## Automatická aktualizácia

Od verzie 1.8.0 si appka nové verzie stiahne sama a zapne ich pri ďalšom otvorení. Vypne sa v **Nastavenia → Automatická aktualizácia**.

- Pozrie sa minútu po spustení a potom každých 6 hodín do `docs/update` na webe projektu.
- Spustí iba to, čo je **podpísané** kľúčom autora. Verejná časť kľúča je v `app/service/update.pem`.
- Keď sa nová verzia trikrát po sebe nerozbehne, vráti sa tá z balíka.
- Zmeny v `config.xml`, `start.html`, `js/start.js` a `service/index.js` treba stále nainštalovať.

Vydanie: `python release.py` (treba `cryptography` a súkromný kľúč, ktorý v repozitári nie je) a push `docs/update`.

## Hľadanie reklám

Nič netreba nastavovať. Appka skúša po poradí:

1. **Spoločný server** má časy reklám populárnych staníc hotové. Appka si stiahne jeden malý súbor na deň.
2. Čo tam chýba, nájde **televízor sám**, podľa zvuku.

Ako sa reklama spozná:

- Reklamy, upútavky a znelky znejú viackrát, film iba raz. Zvuk nahrávky sa porovná s inými reláciami tej istej stanice.
- Žiadny zoznam reklám netreba, nové sa nájdu rovnako ako staré.
- Repríza a zvučka seriálu sa od reklamy odlíšia podľa toho, ako dlho znejú rovnako.

Keď hľadá televízor:

- Čo už počul, si pamätá (40 relácií). S každou ďalšou je hľadanie presnejšie a sťahuje sa menej.
- Sťahuje len zvuk, asi 1 až 1,5 MB na minútu relácie, iba keď obraz hrá bez problémov.

Vypne sa v **Nastavenia → Reklamy v archíve**, zdroj sa vyberá v **Reklamy hľadá**.

### Spoločný server

Beží na ňom `ads/collect.js` (Node.js 18+, Python s `numpy`, `ffmpeg`). Prihlási sa vlastným účtom, prejde relácie, ktoré skončili,
a zverejní **iba časy** reklám. Nahrávky ani zvuk neukladá, ostáva mu len odtlačok zvuku.

- Naraz má otvorenú najviac jednu nahrávku, asi na pol minúty, a hneď ju vráti.
- 10 staníc: asi 3 % výkonu malého servera a 27 GB sťahovania denne. Strop je v `COLLECT_HOURS`.
- Na začiatku prejde celý archív (`COLLECT_DEPTH`): 14 dní je jednorazovo asi 300 GB za 2 až 3 dni.
- Súbory rozdáva Cloudflare zo svojej kópie, počet televízorov server nezaťaží.
- Účet sa zadáva príkazom `moja-tv-account` priamo na serveri.
- Adresa je v `app/service/index.js` (`SHARED`).

Prevádzkovať ho treba so súhlasom prevádzkovateľa televízie.

### Počítač doma (voliteľné)

Je rýchlejší a okrem zvuku vidí aj obraz (vekovú značku). Prepína sa v **Nastavenia → Reklamy hľadá**.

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
Na spoločný server (`ads/notes.js`) idú pod náhodným šesťmiestnym číslom dve veci:

- **raz za deň**, že appka funguje: verzia, typ televízora a IP adresa
- **chyby**: chyba a pár riadkov pred ňou, názov stanice a posledné tlačidlá

Po 14 dňoch sa zmažú. Autor ich vidí na stránke `ads/view.js`, tá je iba za prihlásením.
Appka to pri prvom spustení povie, dovtedy neposiela nič. Vypne sa tam alebo v **Nastavenia → Hlásenie chýb**.

## Súkromie

- Heslo ostáva v úložisku appky na TV, ak divák nechá zapnuté zapamätanie. Nie je šifrované.
- Appka hovorí iba so servermi televízie, so spoločným serverom s časmi reklám, s počítačom doma, ak je nastavený, a s Home Assistantom, ak ho divák zapne a spojí.
- Spoločný server sa nedozvie, čo sa pozerá: appka si berie celý deň všetkých staníc naraz. Účet sa mu neposiela a prístupy k časom sa nezapisujú. Názov stanice dostane iba pri hlásení chyby, a to sa dá vypnúť.
- Home Assistant sa dozvie kanál, program a stav prehrávania. E-mail ani heslo nie.

## Vývoj

| Priečinok | Čo v ňom je |
|---|---|
| `app/js` | obrazovka, prehrávanie, obnova streamu |
| `app/service` | služba na TV: prihlásenie, kanály, archív |
| `ads` | hľadanie reklám na počítači doma a na spoločnom serveri |
| `custom_components` | integrácia pre Home Assistant |
| `simulator` | televízor s ovládačom na skúšanie v počítači |
| `test` | testy s vlastným testovacím serverom, bez účtu |

`node dev.cjs` spustí appku v počítači na <http://localhost:8390>.

`node simulator/simulator.cjs` otvorí televízor s ovládačom na klikanie (treba Edge alebo Chrome). `node simulator/simulator.cjs demo` spustí to isté so skúšobným vysielaním, bez účtu (treba aj `ffmpeg`).

Testy (treba `ffmpeg`, Playwright a Edge alebo Chrome):

```
node test/keeper.cjs
node test/log.cjs
node test/phone.cjs
node test/remote.cjs
node test/lists.cjs
node test/breaks.cjs
node test/update.cjs         # treba PW a BROWSER_EXE ako nižšie
node test/collect.cjs        # FULL=1: aj so skutočným hľadaním
NODE=node pytest test/test_integration.py   # treba pytest-homeassistant-custom-component
PW=<cesta k playwright> BROWSER_EXE=<cesta k prehliadaču> node test/run.cjs
TV=1 PW=… BROWSER_EXE=… node test/fuzz.cjs 1,2,3
```

Kód beží na Chromium 63 a Node.js 4, preto je napísaný v staršom JavaScripte.

## Licencia

[MIT](LICENSE)
