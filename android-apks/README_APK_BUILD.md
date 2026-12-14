# LernOS Android APK Build-Paket (Scanner, Tablet & Handy)

Dieses Paket baut **3 eigenständige, signierte Android-APKs**, die parallel oder auf verschiedenen Geräten installiert werden können:

1. **`LernOS-Scanner.apk`** (`de.lernos.scanner`) — öffnet direkt im mobilen Arbeitsblatt-Scanner (`/?mode=scanner`) mit Kamera- & Foto-Upload-Zugriff.
2. **`LernOS-Tablet.apk`** (`de.lernos.tablet`) — öffnet direkt in der Tablet-Ansicht (`/?device=tablet`) inklusive Fachbuch-PDF, Collegeblock, Stundenplan und Mein Ordner.
3. **`LernOS-Handy.apk`** (`de.lernos.handy`) — öffnet direkt in der Smartphone-Ansicht (`/?device=smartphone`).

## So baust du die 3 fertigen APKs kostenlos über GitHub Actions

1. Erstelle ein neues (auch privates) Repository auf **GitHub**.
2. Entpacke dieses ZIP und lade den Inhalt (inklusive des versteckten Ordners `.github/workflows/build-apks.yml`) in dein GitHub-Repository hoch.
3. Öffne auf GitHub den Tab **Actions** → wähle **Build 3 Android APKs (Scanner, Tablet, Handy)** → klicke auf **Run workflow** (du kannst dort optional auch eine andere Ziel-URL eintragen).
4. Nach ca. 1–2 Minuten kannst du unter **Artifacts → `LernOS-Android-APKs`** alle drei fertigen `.apk`-Dateien herunterladen.
5. Lade die 3 `.apk`-Dateien anschließend auf deiner **Download-Webseite** hoch, damit sie direkt per Klick installiert werden können.

## Lokaler Build mit Android Studio / Gradle (optional)

Falls du Android Studio oder das Android SDK lokal installiert hast, führe im Ordner aus:

```bash
gradle assembleScannerRelease assembleTabletRelease assembleHandyRelease
```
