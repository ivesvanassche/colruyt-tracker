# Colruyt-prijzen

Persoonlijke tracker van alle Colruyt-prijzen, met prijsgeschiedenis, stijgers en dalers, promo's, een prijsindex en een boodschappenlijstje.

## Waar komt de data vandaan?

We scrapen Colruyt niet zelf. De data komt uit de open data van
[BelgianNoise/colruyt-products-scraper](https://github.com/BelgianNoise/colruyt-products-scraper).
Dat project haalt elke dag de volledige Colruyt-catalogus op en zet die als JSON-bestanden in een publieke bucket
(`https://s3.nasaj.be/colruyt-data/`), voor winkel **605** sinds juni 2023 en voor **3294 (Genk)**.

Ons script `scripts/update.py`:
- downloadt nieuwe dumps (de laatste 30 dagen elke dag, oudere dumps één per week)
- bewaart per product enkel de prijswijzigingen
- berekent stijgers en dalers (week, maand, kwartaal, jaar, sinds eerste meting), promo's, nieuwe producten en een prijsindex per categorie

Wat er **niet** in zit: de promokorting zelf. Die promobestanden zijn niet publiek.
Je ziet wel welke producten in promo zijn (en tot wanneer), en bij meerstuksacties de prijs vanaf een bepaald aantal.

## Installatie (eenmalig)

1. Maak een nieuwe GitHub-repo `colruyt-tracker` en upload alle bestanden uit deze map. Vergeet de map `.github` niet.
2. Ga naar **Settings → Pages → Build and deployment → Source** en kies **GitHub Actions**.
3. Ga naar **Actions → Prijzen bijwerken → Run workflow**.
   - De eerste keer zijn er ongeveer 210 dumps in te halen (~18 MB per stuk).
   - Standaard verwerkt elke run er 40, dus na ongeveer 5 dagen is alles binnen. Je kunt ook een paar keer manueel op "Run workflow" drukken.
   - Zet het aantal liever niet veel hoger: het is de server van een hobbyproject.
4. De site staat daarna op `https://<jouw-gebruikersnaam>.github.io/colruyt-tracker/`.

Daarna draait de workflow elke dag automatisch. De data staat op de branch `data`, die telkens maar één commit bevat. Zo wordt de repo niet elke dag groter.

## Andere winkel

Zet `PLACE_ID` in `.github/workflows/update.yml` op `3294` (Genk), verwijder de branch `data` en draai de workflow opnieuw.
Komt jouw eigen winkel niet in de open data voor? Dan zijn de prijstrends nog steeds bruikbaar, want Colruyt-prijzen verschillen per winkel maar een beetje.
Exacte prijzen van je eigen winkel vragen een eigen scraper: dat is een volgende stap.

## Lokaal draaien (optioneel)

```
python scripts/update.py --max-files 5
python -m http.server
```
Open daarna http://localhost:8000. Je hebt enkel Python 3.9+ nodig, zonder extra pakketten.

## Bestanden

| Bestand | Inhoud |
|---|---|
| `data/products.json` | alle producten ooit gezien, met de huidige prijs |
| `data/history/00..99.json` | prijswijzigingen per product: `[datum, prijs, promo]` |
| `data/stats.json` | stijgers/dalers, promo's, nieuw, prijsindex |
| `data/state.json` | welke dumps al verwerkt zijn |

## Weekmenu & recepten

Tabblad **Weekmenu**: elke week 5 avondmaaltijden uit `recepten.json` (ruim 100 budgetrecepten).
Bij **Alle recepten** zoek je op naam of ingrediënt (bv. `quiche` of `kip broccoli`); ook het zoekveld op tabblad **Zoeken** toont passende recepten.
- Elk ingrediënt wordt gekoppeld aan het Colruyt-product dat het minst kost voor de hoeveelheid die je nodig hebt.
- De keuze van het weekmenu gebeurt bij de eerste run van de week, met wat variatie: goedkope recepten en promo's krijgen voorrang, er is minstens 1 vegetarisch gerecht, hetzelfde soort vlees of vis komt maximaal 2× voor, en de recepten van de vorige 2 weken worden zoveel mogelijk vermeden.
- Gerechten met groenten van het seizoen krijgen voorrang, verse groenten buiten het seizoen zakken. De maanden per groente staan in `seizoen.json` (Belgisch seizoen; `z` = naam van het ingrediënt, `m` = maanden). Diepvries en blik zakken nooit.
- Op de site kies je het aantal personen. Met "Ander recept" wissel je een dag, en je kunt een ingrediënt of de hele week op je lijstje zetten (gelijke producten worden samengeteld).
- Producten "uit de voorraadkast" (olie, boter, bloem, kruiden, look ...) tellen mee in de prijs per portie, maar komen niet op het lijstje.

**Zelf recepten toevoegen of aanpassen:** bewerk `recepten.json` op GitHub. Per ingrediënt:
`n` naam, `q` hoeveelheid (voor 4 personen), `u` eenheid (`g`, `ml` of `st`),
`z` zoektermen (alle woorden moeten in de productnaam staan; `*` = woord begint met), `x` woorden om uit te sluiten,
`c` categorieën, `v: 1` voor voorraadkast. Na het opslaan wordt de site automatisch opnieuw opgebouwd.

## Basislijst

Tabblad **Basislijst**: je vaste producten (startlijst in `basislijst.json`).
- Vink aan wat je deze week nodig hebt en kies **Aangevinkte op lijstje**.
- Elk item kan gekoppeld zijn aan een Colruyt-product (🔗). Dan zie je prijs en promo's. Zonder koppeling komt het als tekst op je lijstje.
- Producten toevoegen, hernoemen en verwijderen doe je op de site zelf.

## Weekmenu kiezen & historie

Met **Kies dit als weekmenu** bewaar je het menu van de week (na eventueel "Ander recept"). Onder het menu staat **Mijn gekozen weekmenu's**, met de mogelijkheid om een oud menu opnieuw te gebruiken.

## Synchronisatie (pc ↔ gsm)

Alles wat je op de site doet (lijstje, vinkjes, basislijst, weekmenu's, tickets) wordt **versleuteld** bewaard in het bestand `state.enc` op de branch `mijn` van je repo. Zonder je wachtwoord is het onleesbaar.

1. Maak een GitHub-sleutel: github.com → je profielfoto → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
   - Naam: `colruyt-sync`, vervaldatum: zo lang als je wilt (bv. 1 jaar)
   - **Repository access → Only select repositories → colruyt-tracker**
   - **Permissions → Repository permissions → Contents → Read and write**
   - Generate token en kopieer hem (begint met `github_pat_`)
2. Op de site: klik rechtsboven op **☁** → vul de sleutel en een zelfgekozen wachtwoord in → **Koppelen**.
3. Gsm: in hetzelfde venster staat een QR-code. Scan die met je gsm: de **Gsm-lijst** (`lijst.html`) opent en is meteen gekoppeld. Zet die pagina op je beginscherm.

## Tickets

Tabblad **Tickets**: sleep een PDF of screenshot van je digitale kasticket erin (of plak de tekst). De tekst wordt in je browser gelezen (PDF rechtstreeks, screenshots met tekstherkenning), je kijkt de regels na en slaat op. Daarna:
- uitgaven per maand en per categorie
- prijscontrole per ticket (betaald vs. lijstprijs op die dag)
- gekochte producten verdwijnen van je lijstje
- producten die je vaak koopt, worden voorgesteld voor je basislijst

## Voorraad

Tabblad **Voorraad** (op de gsm: `voorraad.html`): wat er in je kasten en je diepvries ligt, per plaats.
- Pakken, blikken en diepvries tel je met + en −. Olie, bloem en kruiden staan op genoeg, bijna op of op. Tik op een naam om dat, de plaats of een datum aan te passen.
- **Aankopen erbij:** op de gsm-lijst met "Klaar: in mijn voorraad zetten", of bij het opslaan van een kasticket. Wat al via de lijst binnenkwam, telt bij het ticket niet opnieuw mee.
- **Gekookt:** onderaan een recept stelt de site voor wat eraf mag. Jij bevestigt.
- **Diepvries → Kijk in mijn voorraad:** recepten waarvoor je het minst moet bijkopen.
- **Leegeten:** een afvinklijst met gerechten om een lade leeg te eten. Ze komt binnen via een link (`voorraad.html#leegeten=…`) en staat dus niet in de repo.
- **Lijst inladen:** één product per regel, `plaats | naam | aantal`.

Elk product heeft een eigen sleutel in de synchronisatie (`colruyt-vr-…`), zodat pc en gsm elkaar niet overschrijven.

## Later
- Andere supermarkten (AH, Jumbo, Carrefour, Lidl/Aldi-promo's)
- Eventueel een eigen scraper voor je eigen Colruyt-winkel
