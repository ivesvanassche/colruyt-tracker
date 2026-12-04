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

Tabblad **Weekmenu**: elke week 5 avondmaaltijden uit `recepten.json` (80 budgetrecepten).
- Elk ingrediënt wordt gekoppeld aan het Colruyt-product dat het minst kost voor de hoeveelheid die je nodig hebt.
- De keuze van het weekmenu gebeurt bij de eerste run van de week, met wat variatie: goedkope recepten en promo's krijgen voorrang, er is minstens 1 vegetarisch gerecht, hetzelfde soort vlees of vis komt maximaal 2× voor, en de recepten van de vorige 2 weken worden zoveel mogelijk vermeden.
- Op de site kies je het aantal personen. Met "Ander recept" wissel je een dag, en je kunt een ingrediënt of de hele week op je lijstje zetten (gelijke producten worden samengeteld).
- Producten "uit de voorraadkast" (olie, boter, bloem, kruiden, look ...) tellen mee in de prijs per portie, maar komen niet op het lijstje.

**Zelf recepten toevoegen of aanpassen:** bewerk `recepten.json` op GitHub. Per ingrediënt:
`n` naam, `q` hoeveelheid (voor 4 personen), `u` eenheid (`g`, `ml` of `st`),
`z` zoektermen (alle woorden moeten in de productnaam staan; `*` = woord begint met), `x` woorden om uit te sluiten,
`c` categorieën, `v: 1` voor voorraadkast. Na het opslaan wordt de site automatisch opnieuw opgebouwd.

## Later
- Andere supermarkten (AH, Jumbo, Carrefour, Lidl/Aldi-promo's)
- Eventueel een eigen scraper voor je eigen Colruyt-winkel
