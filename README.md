# LaserWerk

Eigene Android-App für den Huepar-Kreuzlinienlaser **S04CG-C** (S-Serie, Bluetooth).

- **Laser:** 4 Linien mit Live-Rückmeldung, Puls, Neigung X/Y, Szenen, Auto-Aus, Fernbedienungs-Tasten
- **Messen:** Bodenvermessung mit Grundriss, Raster, Messmodus, Heatmap, Schichtdicke, Materialrechner, Export (Bericht/PNG/CSV/JSON)
- **Werkzeuge:** Wasserwaage (Handy oder Laser), Gefälle, Abstände, Notizen

## Update-Kanal
`latest.json` zeigt auf die aktuelle APK in `apk/`. Die App prüft bei jedem Start (versionCode, Größe, SHA-256).

## Aufbau
- `app/src/main/assets/` – Oberfläche (HTML/CSS/JS in WebView), `mess-core.js` = Rechenkern Bodenvermessung
- `app/src/main/java/de/hitzler/laserwerk/` – Bridge: Bluetooth LE, Dateien, Teilen, Updates
- `tests/mess-core.test.js` – `node tests/mess-core.test.js`

## Protokoll S-Serie (ausgelesen)
- Senden: `DB <Länge> <Daten> AA <CRC-8>` (Polynom 0x07 über alle Bytes davor), Tasten `DB 02 01 0n`, Puls `DB 03 01 05 01`
- Status (4×/s): `DB 0F 01 EB <float X> <float Y> FF 01 10 <Bits> 01 AA <CRC-8 ohne AA>`

Build ohne Gradle: aapt2 → javac → d8 → zipalign → apksigner (Schlüssel liegt nicht im Repo).
