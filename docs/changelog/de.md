# Änderungen

Was sich in jeder Version von Mira Task geändert hat. Der Inhalt entspricht [CHANGELOG.md](../../CHANGELOG.md); **Verwaltung → Aktualisierung** zeigt diese Datei, wenn die Seite auf Deutsch ist. Ab 0.2.10.

## [Unreleased]

## [0.2.57] - 2026-12-31

- Fragen Sie nach etwas, das Mira Task nicht hat, sagt **Mira** jetzt, dass es das nicht gibt, und nennt, was Sie stattdessen verwenden, mit den passenden Seiten der Anleitung. Das sind Funktionen wie eine mobile App, Videokonferenzen, elektronische Genehmigungen, das Kopieren einer Karte, eine Einstellung der Schriftgröße oder ein kostenpflichtiger Tarif. Bisher zeigte Mira manchmal die nächstliegende Seite der Anleitung und antwortete, als hätte Mira Task die Funktion. Diese Funktionen stehen in einer Tabelle auf einer neuen Seite der häufig gestellten Fragen in der Anleitung, und Mira antwortet anhand dieser Tabelle.
- Fragen Sie mit einem Namen, den die Tabelle nicht verwendet, etwa „Wie dupliziere ich eine Karte?“, wählt **Mira** die Funktion aus der Tabelle, und der Server prüft nach der Bedeutung, dass sie die nächstliegende ist, bevor Mira sagt, dass es sie nicht gibt. Nach zwei solchen Fragen lernt Mira das Wort als anderen Namen dieser Funktion und antwortet danach allein anhand dieses Wortes. Auch diese Wörter erscheinen unter **Von Mira gelernte Wörter** in **Verwaltung → KI-Einstellungen**, mit dem Namen der Funktion, und lassen sich wie die anderen löschen.

## [0.2.56] - 2026-12-31

- **Mira** lernt jetzt auch Wörter, die nicht in der Anleitung stehen, etwa einen anderen Namen, den Ihre Firma für eine Funktion verwendet. Kommt ein solches Wort in zwei Fragen vor, ist sich Mira jeweils sicher, um welche Seite der Anleitung es geht, und findet die Suche in der Anleitung dieselbe Seite, lernt Mira das Wort als Wort dieser Seite. Danach findet die Suche die Seite über dieses Wort auch ohne KI. Ein Superadministrator sieht diese Wörter unter **Von Mira gelernte Wörter** in **Verwaltung → KI-Einstellungen** und kann ein falsch gelerntes Wort **Löschen**; ein gelöschtes Wort wird nicht noch einmal gelernt.

## [0.2.55] - 2026-12-30

- Fragt man, ob die Person, die eine Karte hat, gerade online ist, etwa „Ist die Person mit der Suchkarte, nach der ich gestern gefragt habe, online?“, nennt **Mira** jetzt, wer die Karte hat, und sagt, ob diese Person online ist. Vorher nannte sie manchmal jemand anderen, der online war.
- Fragt man, was an einem Tag im Kalender steht, etwa „Was habe ich morgen?“, antwortet **Mira** jetzt immer aus **Mein Kalender**. Vorher antwortete sie manchmal mit der Handbuchseite zum Kalender, ließ eine Schaltfläche blinken und verlinkte Handbuchseiten unter der Antwort. Fragt man, wie man etwas im Kalender macht, antwortet sie weiterhin aus dem Handbuch.

## [0.2.54] - 2026-12-30

- **Mira** beantwortet jetzt Fragen zu deinem Kalender, etwa „Was steht heute bei mir an?“, „Habe ich morgen ein Meeting?“ oder „Welche freien Tage gibt es diesen Monat?“. Sie liest, was **Mein Kalender** dir zeigt: deine eigenen Termine, die verbundenen Kalender, Start- und Fälligkeitstage deiner Karten und die freien Tage. Sie liest nur den Kalender der fragenden Person und gibt die Termine anderer nicht weiter, auch nicht an Administratoren. Fragt man nach Kalender und Board zugleich, beantwortet sie beides.
- Fragt man, was man heute gesagt hat, nennt **Mira** jetzt alle Gespräche von heute nach der Zeit, nicht nur die, in denen „heute“ vorkommt. Bittet man sie, zusammenzufassen, woran man arbeitet, nennt sie nur die eigenen Karten statt die aller.

## [0.2.53] - 2026-12-30

- Fragt man, wo der **Papierkorb** ist, lässt **Mira** jetzt wie in der Antwort den Papierkorb unten in der mittleren Leiste blinken statt das **Board-Menü**. Fragt man, wie man Gelöschtes zurückholt, blinkt weiterhin das **Board-Menü**.

## [0.2.52] - 2026-12-30

- Nennt eine Frage keine Karte, etwa „Worauf sollte ich gerade achten?“ oder „Fass dieses Board zusammen“, liest **Mira** zuerst die Karten, die sich zuletzt bewegt haben: die in den letzten sieben Tagen geändert oder kommentiert wurden und die, nach denen du Mira vor heute gefragt hast. Auf einem Board mit vielen Karten nennt sie so die wenigen lebendigen, statt alle aufzuzählen. Fragt man, ob es überfällige, unzugewiesene oder dringende Karten gibt und wie man sie ändert, beantwortet sie beides.
- Ist **Miras Gedächtnis** eingeschaltet und stellst du dieselbe Frage noch einmal, zeigt Mira sofort die frühere Antwort, wenn sich nichts geändert hat, was sie angesehen hat (Karten, Personen, Einträge). Hat sich etwas geändert, sieht sie neu nach und antwortet neu.

## [0.2.51] - 2026-12-30

- **Mira** sieht jetzt überall in Mira Task nach, bevor sie antwortet: im geöffneten Board, in der Anleitung, im Team, in dem, was zuletzt getan wurde, und in früheren Gesprächen mit Mira. So beantwortet sie auch eine Frage nach zwei Dingen zugleich ganz, etwa „Wer hat die Zahlungskarte, und wie ändere ich, wer sie hat?“ oder „Ist die Person, die diese Karte hat, gerade online?“. Fragt man, wie etwas geht, das die Anleitung nicht kennt, antwortet sie weiterhin nur aus der Anleitung.

## [0.2.50] - 2026-12-30

- **Miras Gedächtnis**: Mira behält jetzt, was man sie gefragt und was sie geantwortet hat, sodass man an ein früheres Gespräch anknüpfen kann, etwa „Was habe ich gestern gefragt?“ oder „Wer hat die Karte, nach der ich gefragt habe, jetzt?“. Sie antwortet mit dem, was sie damals sagte, und damit, wie die Karte jetzt ist und was sich seitdem geändert hat, und lässt Gespräche über Boards oder Karten weg, die man nicht mehr sehen darf. Die Gespräche sieht nur man selbst, nicht einmal ein Administrator. Ausschalten oder ein Gespräch oder alle löschen geht unter **Mein Konto** → **Kontoeinstellungen** → **Mira**; ein Superadministrator kann es in den **KI-Einstellungen** für das ganze Team ausschalten.

## [0.2.49] - 2026-12-30

- Mira Task hält jetzt jede Änderung einer Karte fest, sobald sie geschieht: wer sie in eine andere Spalte oder nach Erledigt verschoben hat, wer Titel, Fälligkeit, zuständige Person, Priorität oder Labels von was zu was geändert hat, und wer jemanden in ein Board aufgenommen oder daraus entfernt hat. **Mira** antwortet aus diesem Verlauf: Fragt man, wer eine Karte nach Erledigt verschoben hat, nennt sie die Person, die es getan hat, nicht die zuständige. Der Verlauf beginnt mit diesem Update; von Änderungen davor sagt Mira, dass sie nicht bekannt sind.

## [0.2.48] - 2026-12-30

- **Mira** beantwortet jetzt Fragen zum Team, etwa wer gerade online ist, wer Superadministrator ist oder wie viele es sind, aus dem, was der Server weiß: nur die Personen, die man sehen darf, mit ihren Rollen, und wer Mira Task geöffnet hat, wie es der grüne Punkt am Bild zeigt. Was jemand gerade tut oder wann jemand zuletzt da war, kann sie nicht wissen, und das sagt sie.
- **Mira** beantwortet jetzt, was zuletzt getan wurde, etwa „Was ist gestern passiert?“ oder „Welche Karten haben Kommentare bekommen?“, aus dem Verlauf aller Boards, die man sieht: wer wann eine Karte angelegt, kommentiert, umgeschrieben oder gelöscht hat, welche Karten erledigt wurden und welche die meisten Kommentare haben. Die Tage sind die der Frage, sonst die letzten 7, oder die letzten 30, wenn in diesen nichts war. Wer eine Karte in eine andere Spalte verschoben hat, wird nicht festgehalten, und das sagt Mira auch.
- Fragt man auf einem Board, wer eine Karte nach Erledigt verschoben hat, sagt **Mira** jetzt, dass das nicht festgehalten wird, statt die zuständige Person zu nennen; fragt man, wer die eigenen Karten kommentiert hat, liest sie die Kommentare der Karten, die man hat.

## [0.2.47] - 2026-12-30

- Erledigte Karten ganz ohne Label erhalten jetzt auch eines von der KI. Karten, die innerhalb einer Minute nach dem Anlegen erledigt wurden, bekamen bisher keines. In den letzten zwei Wochen erledigte Karten erhalten es von selbst, ältere, wenn ein Super-Administrator unter **KI-Labels** auf **Labels neu zuweisen** drückt. Erledigte Karten mit Labels behalten sie.

## [0.2.46] - 2026-12-30

- Fragt man **Mira**, wie ein **Dokumentenboard** angelegt wird, antwortet sie aus der Anleitungsseite zum Anlegen von Boards und lässt in der Board-Liste **Neues Dokumentenboard** blinken, nicht mehr **Neue Seite**. Die Seite sagt jetzt, dass sie für Kanban-Boards, Dokumentenboards und Prozesse gilt.

## [0.2.45] - 2026-12-30

- Die Stelle, die **Mira** blinken lässt, fällt sofort auf: ein dickerer Rahmen, von dem eine Welle ausgeht, die Stelle selbst grün hinterlegt, der Rest des Bildschirms kurz abgedunkelt, und ein größerer Pfeil, der im mittleren Streifen und in Menüs von der Seite zeigt, damit er den nächsten Eintrag nicht verdeckt.

## [0.2.44] - 2026-12-30

- Fragt man nach etwas, das in einer anderen Ansicht getan wird, sagt **Mira Task** selbst über der Antwort „Das ist nicht in dieser Ansicht. Es geschieht auf einem Kanban-Board.“, und die KI schreibt nur die Schritte. Wo man beginnt, rät die KI nicht mehr: Es folgt aus der Anleitungsseite, die Mira gefunden hat, über eine Tabelle, die jede Seite mit ihrer Stelle in der Ansicht verbindet.
- Auf der Anleitungsseite **화면 지도** (Karte der Ansichten) verweist jede Stelle auf die Seiten, deren Schritte dort beginnen.
- Die Schaltfläche **… öffnen und zeigen** verschwindet, sobald die Stelle in der geöffneten Ansicht blinkt.
- Bei offenem Chat öffnet sich das Menü **Mein Konto** darüber und ist nicht mehr dahinter verborgen.

## [0.2.43] - 2026-12-30

- **Mira** kennt die Karte der Ansichten: in welcher Ansicht jede Stelle liegt und wie man dorthin kommt. Fragt man nach etwas, das in einer anderen Ansicht getan wird, etwa eine Karte anlegen, während ein **Dokumentenboard** offen ist, sagt sie das und bietet eine Schaltfläche, die ein passendes Board öffnet und die Stelle dort blinken lässt; das Gespräch bleibt. Für das, was auf einer Karte getan wird, wird ein Board mit Karten gewählt.
- Die Anleitung hat eine neue Seite, **화면 지도** (Karte der Ansichten): jede Ansicht, wie man zu ihr kommt und was darin ist, geschrieben aus derselben Karte, die Mira verwendet.

## [0.2.42] - 2026-12-30

- **Mira** zeigt auch beim Wiederherstellen gelöschter Seiten, wo man klickt: Das Board-Menü blinkt und darin **Gelöschte Seiten**. Beginnen die Schritte einer Seite der Anleitung im Board-Menü, blinkt nach dem Menü auch der genannte Eintrag, etwa **Als CSV exportieren** oder **Board-Leitfaden**, nicht nur das Menü.

## [0.2.41] - 2026-12-30

- **Mira** ist jetzt das Gespräch ganz oben im **Chat** der Mittelleiste, immer da, statt eines eigenen Gesichts und Fensters. Gibt es keine anderen Chats, öffnet der Chat-Knopf sie sofort; ihr Gespräch braucht keine Anfrage, läuft nicht ab und bleibt im Browser. Ihre Antworten sehen aus wie ein Chat mit einer Person, und die gefundenen Seiten der Anleitung sind Links wie eine im Chat geteilte Seite: Sie öffnen sich dahinter, das Gespräch bleibt. Wer neu ist, bekommt sie beim ersten Anmelden einmal von selbst geöffnet.
- **Mira** zeigt fast überall auf dem Bildschirm, wo man klickt: Die Stellen des Bildschirms erhält die KI als eigene Welt, und liegt eine Stelle in einem Menü, Dialog oder Tab, blinkt zuerst das Menü und nach dem Klick die nächste Stelle, mit einem Pfeil darauf. Nach der Arbeit des offenen Boards gefragt, etwa was überfällig ist, antwortet sie aus seinen Karten; das Fragen neben der Zusammenfassung ist in ihr aufgegangen.
- Das **Tutorial** ist entfernt: Wo man klickt, zeigt Mira. Beim Update werden die Boards „Loslegen“ des Tutorials mit dem, was dort zum Üben erstellt wurde, gelöscht.

## [0.2.40] - 2026-12-30

- **Mira** ersetzt die **Hilfe**: Ihr Gesicht schaut über dem Papierkorb halb verborgen hinter dem Rand der Leiste hervor, auf der Seite, die zuletzt gedrückt wurde, dem Board oder der rechten Seite, und zeigt so auch, wo man gerade ist. Gedrückt kommt sie hervor, mit dem Tutorial und den Fragen zu Mira Task; das Eingabefeld bleibt unten, nur das Gespräch scrollt. Die Hilfe-Schaltfläche in der oberen Leiste ist weg: Die Anleitung liest man auf ihrem Board, und ihre Seite zum Bildschirm nennt jetzt die Tastenkürzel.
- **Mira** zeigt, wo man klickt: Sagt man ihr, was man tun möchte, etwa ein Board anlegen, lässt sie die Stelle zum Beginnen blinken, wie das Tutorial, und sagt, dort zu klicken. Machen das nur Administratoren, blinkt nichts, und sie sagt, wen man fragen kann.

## [0.2.39] - 2026-12-30

- **Hilfe** sagt, wenn Mira Task eine Funktion nicht hat, statt mit einer ähnlichen zu antworten: Gefragt nach dem Kopieren einer Karte, nach Slack oder Videokonferenzen, sagt sie, dass es das nicht gibt, und nennt dann das Nächstliegende, etwa Webhooks. Die KI prüft, ob die gefundenen Seiten genau das Gefragte tun; nennt der Titel einer Seite es, gilt es als vorhanden.

## [0.2.38] - 2026-12-30

- **Hilfe** weiß, was die fragende Person darf: Der Server sagt der KI, welche der erfragten Dinge sie nach den Rollen der Anleitung tun darf. Ein Mitglied, das kein Board anlegen kann, erfährt, dass Administratoren das tun, und die KI erfindet keine Regeln mehr, etwa dass nur der Eigentümer eines Boards Boards anlegt; ob jemand ein Board besitzt, rät sie nicht, da das je Board verschieden ist.

## [0.2.37] - 2026-12-29

- **Hilfe** liest jede Frage für sich: Wer nach einer Frage zum Wochenbericht etwas Neues fragt, etwa ob es einen Chat gibt, bekommt sie nicht mehr als die vorige gelesen, und die Antwort sagt, wie die neue verstanden wurde. Eine Frage, die zurückverweist, etwa wer das darf, wird weiter mit der vorigen gelesen. Sie findet auch öfter die passende Seite, da sie nicht mehr bei einem Kapitel der Anleitung stehen bleibt.

## [0.2.36] - 2026-12-29

- **Hilfe** versteht Fragen, die Dinge anders nennen als die Anleitung: Gefragt nach DMs, einem Messenger oder Slack, findet sie den 1:1-Chat oder Webhooks. Die KI liest zuerst, was die fragende Person tun will und welche Seiten im Inhaltsverzeichnis der Anleitung das tun; die Antwort kommt weiterhin nur aus diesen Seiten. Wo sie die Frage so gelesen hat, sagt die Antwort, wie sie sie verstanden hat. Tut nichts in der Anleitung, was gefragt wurde, sagt die Hilfe das, ohne die KI zu fragen. Wen man fragen soll, steht nur dort, wo die Frage eindeutig davon handelt.

## [0.2.35] - 2026-12-29

- **Die Anleitung von Mira Task** kommt mit dem Server: ein schreibgeschütztes Dokumentenboard, **Mira Task 사용법**, mit allen Funktionen auf 115 kurzen Seiten mit Bildern der Ansichten, vorerst auf Koreanisch. Der Server schreibt es beim Start und nach einer Aktualisierung, die es ändert, erneut. Die Seiten behalten ihre Nummern, Links auf sie bleiben gültig. Niemand ändert es, auch kein Superadministrator, und die Suche des Teams lässt es aus.
- **Hilfe** beantwortet Fragen zu Mira Task aus dieser Anleitung und verlinkt die gefundenen Seiten unter der Antwort. Was nur Administratoren tun, sagt sie, wen man fragen soll; steht etwas nicht in der Anleitung, sagt sie das. Sie wird mit **Zum Board fragen** unter **Verwaltung → KI-Einstellungen** ein- und ausgeschaltet. Ist die KI aus, zeigt die Hilfe das Inhaltsverzeichnis der Anleitung und findet Seiten nach ihrem Titel.

## [0.2.34] - 2026-12-29

- **An anderen Server senden** im Board-Menü: Ein Eigentümer eines Boards, der Administrator ist, legt das Board mit Seiten oder Karten, Kommentaren, Versionsverlauf, Anhängen und Bildern in eine mit einer Passphrase gesperrte Datei, und ein Administrator eines anderen Mira Task übernimmt sie unter **Verwaltung → Importieren**. Zuerst sieht er, was darin ist und wem die Personen dort zugeordnet werden (dieselbe E-Mail oder wen er wählt). Links auf das Board führen zum neuen Board. Erneut gesendet, ändert es nur den Inhalt dieses Boards und lässt, wer es sehen und bearbeiten darf, wie es ist; so bleibt ein Board wie ein Handbuch auf einem anderen Server aktuell.
- **KI-Einstellungen löschen** unter **Verwaltung → KI-Einstellungen**: entfernt die dort gewählten KI-Server, Token, Modell und Embedding-Modell auf einmal und kehrt zu `.env` zurück, auch wenn dieser Server nicht antwortet oder die KI aus ist.

## [0.2.33] - 2026-12-29

- Kann **E-Mail (SMTP)** einen Mailserver nicht nutzen, sagt es, was schiefging, statt alles prüfen zu lassen: keine Antwort, etwa wenn eine Firewall oder eine Cloud den Port sperrt; eine Verschlüsselung, die nicht zum Port passt; ein Port, der keine Verbindung annimmt; eine Adresse, die nicht gefunden wird; Konto oder Passwort abgelehnt; ein Zertifikat, dem nicht vertraut wird. Die Testmail sagt dasselbe.

## [0.2.32] - 2026-12-29

- Die Schaltfläche **Aktualisierung** nimmt eine Version nur, wenn ihr Tag mit einem Schlüssel aus `release-signers` signiert ist, wie die laufende Version die Datei hat; der Schlüssel liegt nicht bei GitHub. Eine Version, die jemand nach einem Einbruch ins GitHub-Repository einstellt, wird mit Begründung abgelehnt, und der laufende Code bleibt. Ab dieser Version werden die Versionen signiert.

## [0.2.31] - 2026-12-29

- In einem Firmennetz, das HTTPS prüft, bleibt `./install.sh` nicht mehr bei „self-signed certificate in certificate chain“ stehen. Unter WSL sucht es unter den Stammzertifikaten, denen Windows vertraut, das eine, das für das vom Netz vorgelegte Zertifikat bürgt, zeigt es und fügt es nach Rückfrage mit sudo zu Linux hinzu; anderswo sagt es, welches Stammzertifikat zu besorgen ist und wie man es hinzufügt. Vertraut das System ihm, Node.js aber nicht, bekommt Node.js die Zertifikate des Systems, für die Pakete, den Server und die Schaltfläche **Aktualisierung**. Die Prüfung wird nie abgeschaltet.

## [0.2.30] - 2026-12-29

- Unter macOS und Linux holt `./install.sh` Node.js 24 von nodejs.org, wenn der Computer kein Node.js 24 oder neuer hat, prüft es mit den veröffentlichten Prüfsummen und legt es in `.node` des Mira-Task-Ordners ab. Es braucht kein sudo, also klappt es auch mit einem Konto ohne Administratorrechte, und der Dienst und die Schaltfläche **Aktualisierung** verwenden es.

## [0.2.29] - 2026-12-29

- Unter Linux öffnet `./install-https.sh` Mira Task im Firmennetz über HTTPS: Es installiert Caddy aus dessen eigenen Paketen (apt, dnf oder yum), prüft die Zertifikatsdateien der Firma oder eine .pfx-Datei oder lässt ein Zertifikat automatisch ausstellen und stellt Mira Task dahinter. `./install.sh` bietet es am Ende an, und erneut mit einem neuen Zertifikat ausgeführt, erneuert es dieses. Die README beschreibt, wo und wie Mira Task läuft: im Internet mit einem Cloudflare-Tunnel, im Firmennetz hinter dem Proxy der Firma, mit Caddy oder einfach über HTTP.
- Hinter Caddy oder nginx, auf diesem Computer oder auf einem anderen, der in der neuen Einstellung `TRUSTED_PROXIES` steht, richten sich die Anmeldegrenzen und die Liste der Sitzungen nach der eigenen Adresse jeder Person aus `X-Forwarded-For` und zählen nicht mehr alle als den Proxy.

## [0.2.28] - 2026-12-29

- Auf einem Server, der ohne HTTPS geöffnet wird, etwa über seine Adresse im Firmennetz, funktionieren das gemeinsame Schreiben einer Dokumentseite und das Senden von Chatnachrichten wieder, und das Kopieren eines Links kopiert ihn; die Einstellung für Browser-Benachrichtigungen, die der Browser nur über HTTPS erlaubt, wird dort nicht angezeigt.

## [0.2.27] - 2026-12-29

- Ein Browser öffnet nicht mehr die Seite der Version vor einem Update aus seinem Cache und bittet dann um Neuladen, als sei eine neue Version erschienen: Die Seite wird bei jedem Öffnen beim Server angefragt.

## [0.2.26] - 2026-12-29

- Der Server ist unter Last schneller: Er bereitet jede Datenbankabfrage nur einmal vor und verwendet sie wieder, sodass er bei vielen gleichzeitigen Nutzern etwa 10–25 % mehr Anfragen beantwortet, am meisten, wenn viele Seiten offen sind.

## [0.2.25] - 2026-12-29

- `npm run perf` misst, wie schnell Mira Task auf dem eigenen Rechner ist: Es startet einen eigenen Server mit Team, Boards, Karten und Kommentaren, schickt Anfragen einzeln und von vielen gleichzeitig und entfernt am Ende alles. Führen Sie zuerst `npm run build` aus.

## [0.2.24] - 2026-12-29

- Eine Sicherung lässt sich in der Seite wiederherstellen: Unter Verwaltung → Sicherung → Aus einer Sicherung wiederherstellen wählt der Superadministrator eine und bestätigt mit seinem Passwort. Die aktuellen Daten werden zuerst gesichert, dann startet der Server neu und setzt die Sicherung ein.

## [0.2.23] - 2026-12-29

- Auf einem beendeten Board kann ein Kommentar nicht mehr zurückgenommen werden, auch nicht von seinem Verfasser, sobald dieser die Karte nicht mehr sieht.

## [0.2.22] - 2026-12-29

- Ein Import erreicht nur die Karten, die noch auf seinem Board sind: eine seitdem auf ein anderes Board verschobene wird durch das Fortsetzen des Imports, etwa durch Anhänge, nicht mehr geändert.
- Der Prozess eines beendeten Boards kann nicht mehr geändert werden, auch nicht von seinen Ownern.
- Eine Anfrage an die KI sagt immer, für welchen Teil der KI sie ist, damit ein abgeschalteter Teil nie gefragt wird.
- Wer ein Board nur ansieht, und auf einem beendeten Board niemand, kann dessen Labels nicht mehr ändern oder löschen.
- Das Einschalten der Zwei-Faktor-Anmeldung beendet die anderen Anmeldungen des Kontos, die nur mit dem Passwort gemacht wurden: wo Admins sie benutzen müssen, hätten diese sonst Verwaltungsarbeit tun können.
- Das eigene Board eines anderen öffnet sich nur, wem dort etwas übergeben wurde; für alle anderen ist es nicht da, nicht einmal, wessen es ist.
- Eine Anmeldung, die auf den Code der App oder ein neues Passwort wartet, und ein per Mail gesendetes Passwort für eine Anmeldung enden, wenn sich das Passwort, die Zwei-Faktor-Anmeldung oder das Konto ändert.
- Eine Datei, die noch unterwegs ist, wenn ihre Anmeldung endet, etwa weil das Konto abgeschaltet wird, wird nicht behalten.

## [0.2.21] - 2026-12-29

- Ein Konto, das eine SSO-Anmeldung übernimmt, verliert auch die vorher mit ihm verknüpften anderen Anmeldungen: nur die Anmeldung dessen, dem die Adresse gehört, bleibt verknüpft.
- Eine Anmeldung, deren Passwort gerade geprüft wurde, während das Konto übernommen oder sein Passwort geändert wurde, wird abgelehnt, ebenso ein in dieser Zeit gesetztes neues Passwort.
- Die Live-Aktualisierungen einer abgelaufenen Anmeldung enden vor der nächsten Aktualisierung, die sie nicht mehr erhält.

## [0.2.20] - 2026-12-29

- Nach dem Abmelden erscheint sofort die Anmeldeseite, keine leere Seite, bis die Seite neu geladen ist.
- Der Bildschirm wird nicht mehr leer, wenn eine Meldung erscheint, während sich ein Fenster schließt, etwa gleich nach dem Anlegen eines Prozesses.

## [0.2.19] - 2026-12-29

- Wer von außen nur in ein Board geholt wurde, sieht die Liste der Prozesse nicht mehr; alle anderen sehen die Vorlagen, von den laufenden aber nur die auf Boards, die sie sehen.
- Die Live-Aktualisierungen einer Anmeldung enden, sobald die Anmeldung endet: in einem anderen Browser abgemeldet, abgelaufen, ihr API-Token gelöscht oder das Konto abgeschaltet.
- Ein Konto, das sich bei ausgeschalteter Mail mit einer Adresse angemeldet hat, die nie durch einen Code bestätigt wurde, übernimmt die erste SSO-Anmeldung mit dieser Adresse: Passwort, Zwei-Faktor-Anmeldung, Anmeldungen, API-Token, Links zum Zurücksetzen des Passworts und auf einen Code wartende Anmeldungen fallen weg, wer es angelegt hat, kommt nicht mehr hinein, und **Verwaltung → Sicherheit und Prüfprotokoll** hält es fest. Rolle, Boards und Geschriebenes des Kontos bleiben. Konten aus der Zeit vor dieser Version gelten als bestätigt.
- Ein API-Token, das keine Webhooks bearbeiten darf, erreicht sie nicht mehr, indem die Nummer des Boards anders geschrieben wird, etwa `+1` oder `0x1`: eine Nummer in einer Adresse wird nur in Ziffern angenommen.
- Ein selbsttätiges Update wird nur noch durch das aufgeschoben, was jemand Angemeldetes geändert hat: fehlgeschlagene Anfragen, Anfragen ohne Anmeldung und solche, die nichts ändern, wie An- und Abmelden oder gelesene Benachrichtigungen, schieben es nicht mehr auf.
- Falsche Passwörter werden gezählt, bevor das Passwort geprüft wird, damit viele gleichzeitig nicht mehr über die Grenze kommen; höchstens zwei Passwörter werden zugleich berechnet und hundert warten, darüber hinaus bittet der Server, es etwas später noch einmal zu versuchen. Die Einrichtung eines schon eingerichteten Servers wird sofort abgelehnt.
- Laufende Uploads halten den Platz frei, den sie auf der Festplatte brauchen, damit mehrere gleichzeitig sie nicht über den frei gehaltenen Platz hinaus füllen; einer ohne Größenangabe hält die größte erlaubte Dateigröße, und einer, der über die angegebene Größe hinausgeht, wird gestoppt. Was ein fehlgeschlagener Upload hielt, wird zurückgegeben.
- `WEBHOOK_LOCAL=on` in `.env` lässt Webhooks wieder an den eigenen Rechner des Servers gehen, etwa an ein dort laufendes n8n, was 0.2.18 geschlossen hatte; die Metadaten-Adresse einer Cloud-Maschine bleibt geschlossen.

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
