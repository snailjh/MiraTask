# Änderungen

Was sich in jeder Version von Mira Task geändert hat. Der Inhalt entspricht [CHANGELOG.md](../../CHANGELOG.md); **Verwaltung → Aktualisierung** zeigt diese Datei, wenn die Seite auf Deutsch ist. Ab 0.2.10.

## [Unreleased]

## [0.2.11] - 2026-12-29

- Die **Kontoeinstellungen** haben einen Tab **Ton**: eine Glocke, wenn jemand ein Gespräch anfragt oder dich erwähnt, auf Wunsch auch bei Nachrichten, mit drei Tönen und einer Lautstärke. Er wird auf jedem Computer gewählt und klingelt für alle offenen Tabs nur einmal.

## [0.2.10] - 2026-12-28

- Nach der Schaltfläche **Aktualisierung** wird der erste Start der neuen Version beobachtet: Sie muss innerhalb von drei Minuten als diese Version antworten und eine Minute lang laufen. Sonst wird die vorherige Version von selbst zurückgeholt, mit Code, Seite und Paketen und, falls die neue Version sie geändert hat, auch der Datenbank; **Verwaltung → Aktualisierung** nennt den Grund.
- `./install.sh` ermittelt den Kontonamen mit `id -un`, da `USER` leer ist, wenn das Konto nicht per Anmeldung, `sudo` oder `su` betreten wird.
- Die READMEs erklären, warum Mira Task einfach zu betreiben ist: ein Prozess, eine SQLite-Datei, ein Build, die KI getrennt und ein Datenordner.
- **Verwaltung → Aktualisierung** zeigt die Versionshinweise in der Sprache der Seite. Jede Version nimmt sie aus `docs/changelog` auf Koreanisch, Japanisch, Deutsch, Französisch und Spanisch; eine Version ohne sie wird auf Englisch gezeigt.
- Die READMEs beschreiben die Schritte für einen Linux-Server: ein eigenes Konto, Linger für dieses Konto einschalten, dann `./install.sh` als dieses Konto ausführen.
