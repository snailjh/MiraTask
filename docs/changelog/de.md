# Änderungen

Was sich in jeder Version von Mira Task geändert hat. Der Inhalt entspricht [CHANGELOG.md](../../CHANGELOG.md); **Verwaltung → Aktualisierung** zeigt diese Datei, wenn die Seite auf Deutsch ist. Ab 0.2.10.

## [Unreleased]

## [0.2.18] - 2026-12-29

- Unter **Verwaltung → Sicherheit und Prüfprotokoll** läuft die Zeit eines älteren Eintrags, als ganzes Datum geschrieben, nicht mehr in den Text daneben.
- Die Adresse in den Links von Mails, etwa Benachrichtigungsmails, wird nur noch bei der Anmeldung eines Super-Admins übernommen: Wer sonst sich anmelden kann, kann sie nicht mehr über die vom Browser gesendete Adresse auf eine eigene Seite lenken.
- Ein Webhook kann nicht mehr an den eigenen Rechner des Servers, etwa localhost, oder an die Metadaten-Adresse eines Cloud-Rechners gehen, ob so geschrieben oder so nachgeschlagen; das Netz der Firma bleibt offen.

## [0.2.17] - 2026-12-29

- In einer Tabelle im Text kann die Linie unter einer Zeile gezogen werden, um die Zeile höher oder niedriger zu machen, nie niedriger als ihr Inhalt; die Höhe bleibt erhalten, und ein Doppelklick auf die Linie gibt der Zeile ihre eigene Höhe zurück.
- Bis zu drei Hinweise können zugleich aktiv sein. Sie stapeln sich oben auf dem Bildschirm nach Dringend, Achtung, Info und werden einzeln geschlossen; **Verwaltung → Hinweis** listet sie auf, jeden einzeln zu bearbeiten.
- **Verwaltung → Aktualisierung** kann die Neuerungen einer neuen Version, sobald sie läuft, drei Tage lang als Info-Hinweis für alle zeigen. Das entfällt, wenn drei Hinweise von Personen aktiv sind, und ein neuer Hinweis einer Person nimmt ihn herunter.
- Ein Server, der über die Schaltfläche aktualisiert wird, kann sich unter **Verwaltung → Aktualisierung** in gewählten Stunden von selbst aktualisieren: nur wenn 15 Minuten lang niemand etwas geändert hat, und eine zurückgesetzte Version wird nicht erneut versucht.
- Ein Server, der anhält, wartet bis zu zehn Sekunden, bis laufende Anfragen fertig sind.

## [0.2.16] - 2026-12-29

- In einer Tabelle im Text lässt sich die Linie zwischen zwei Spalten ziehen, um eine Spalte breiter oder schmaler zu machen, auf Karten und auf Seiten einer Dokumententafel; die Breite bleibt erhalten.

## [0.2.15] - 2026-12-29

- Eine in einem Kommentar gerufene KI nennt auf die Frage nach dem Stand einer Karte zuerst, ob sie noch nicht begonnen, in Arbeit oder erledigt ist, und dann Frist und Fortschritt; eine erledigte Karte gilt nicht als verspätet, auch wenn ihre Frist vorbei ist.
- Die Leiste zum Neuladen erscheint nicht mehr während der Beobachtung einer neuen Version, nur weil ein Teil der alten Seite auf dem Server fehlte: auch dann erst, wenn die neue Version die Prüfung bestanden hat. Der Fortschrittsbalken zeigt den laufenden Schritt mit drei Punkten statt eines wandernden Lichts.

## [0.2.14] - 2026-12-29

- Das Tab-Symbol (Favicon) ist neu nach dem heutigen Logo der oberen Leiste gezeichnet: Die Tafel schwebt näher über Miras Kopf.

## [0.2.13] - 2026-12-29

- **Verwaltung → Hinweis** wird bei einem langen Hinweis nicht mehr breiter, wodurch die Kalenderschaltfläche der Endzeit abgeschnitten wurde.

## [0.2.12] - 2026-12-29

- **Verwaltung → Aktualisierung** zeigt die Versionshinweise der laufenden Version sofort aus dem Build: auch wenn der Server eine Version hat, bevor GitHub ihre Veröffentlichung hat, und auf einem Server, der GitHub nicht fragt.
- **Verwaltung → Aktualisierung** zeigt eine Aktualisierung als einen Fortschrittsbalken mit ihren Schritten, vom Druck auf die Schaltfläche über den Neustart bis zur beobachteten ersten Minute der neuen Version, mit vergangener und verbleibender Zeit.
- Die Leiste, die zum Neuladen auffordert, erscheint erst, wenn die neue Version die Prüfung bestanden hat, im selben Moment, in dem die Aktualisierungsseite den Abschluss meldet; diese hat keine eigene Schaltfläche zum Neuladen mehr. Die Leiste und die Hinweise lassen sich auch bei geöffnetem Fenster drücken.

## [0.2.11] - 2026-12-29

- Die **Kontoeinstellungen** haben einen Tab **Ton**: eine Glocke, wenn jemand ein Gespräch anfragt oder dich erwähnt, auf Wunsch auch bei Nachrichten, mit drei Tönen und einer Lautstärke. Er wird auf jedem Computer gewählt und klingelt für alle offenen Tabs nur einmal.

## [0.2.10] - 2026-12-28

- Nach der Schaltfläche **Aktualisierung** wird der erste Start der neuen Version beobachtet: Sie muss innerhalb von drei Minuten als diese Version antworten und eine Minute lang laufen. Sonst wird die vorherige Version von selbst zurückgeholt, mit Code, Seite und Paketen und, falls die neue Version sie geändert hat, auch der Datenbank; **Verwaltung → Aktualisierung** nennt den Grund.
- `./install.sh` ermittelt den Kontonamen mit `id -un`, da `USER` leer ist, wenn das Konto nicht per Anmeldung, `sudo` oder `su` betreten wird.
- Die READMEs erklären, warum Mira Task einfach zu betreiben ist: ein Prozess, eine SQLite-Datei, ein Build, die KI getrennt und ein Datenordner.
- **Verwaltung → Aktualisierung** zeigt die Versionshinweise in der Sprache der Seite. Jede Version nimmt sie aus `docs/changelog` auf Koreanisch, Japanisch, Deutsch, Französisch und Spanisch; eine Version ohne sie wird auf Englisch gezeigt.
- Die READMEs beschreiben die Schritte für einen Linux-Server: ein eigenes Konto, Linger für dieses Konto einschalten, dann `./install.sh` als dieses Konto ausführen.
