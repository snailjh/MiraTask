// A mail server for the tests: takes what is sent on port 4668, and gives it back as JSON on http://localhost:4669/mail.
import http from 'node:http';
import net from 'node:net';

const mails = [];

/** The words of a header, which may be in =?UTF-8?B?…?= or =?UTF-8?Q?…?= pieces. */
const words = (s) =>
  s.replace(/=\?utf-8\?([bq])\?([^?]*)\?=\s*/gi, (_, kind, text) =>
    kind.toLowerCase() === 'b' ? Buffer.from(text, 'base64').toString('utf8') : quoted(text.replace(/_/g, ' ')));
const quoted = (s) => {
  const bytes = [];
  const t = s.replace(/=\r?\n/g, '');
  for (let i = 0; i < t.length; i++) {
    if (t[i] === '=' && /^[0-9A-F]{2}$/i.test(t.slice(i + 1, i + 3))) {
      bytes.push(parseInt(t.slice(i + 1, i + 3), 16));
      i += 2;
    } else bytes.push(...Buffer.from(t[i], 'utf8'));
  }
  return Buffer.from(bytes).toString('utf8');
};
function parse(raw, to) {
  const [head, ...rest] = raw.split('\n\n');
  const headers = {};
  for (const line of head.replace(/\n[ \t]+/g, ' ').split('\n')) {
    const at = line.indexOf(':');
    if (at > 0) headers[line.slice(0, at).toLowerCase()] = line.slice(at + 1).trim();
  }
  const body = rest.join('\n\n');
  const encoding = (headers['content-transfer-encoding'] ?? '').toLowerCase();
  const text = encoding === 'base64' ? Buffer.from(body.replace(/\s/g, ''), 'base64').toString('utf8') : encoding === 'quoted-printable' ? quoted(body) : body;
  return { to, from: headers.from, subject: words(headers.subject ?? ''), text };
}

net.createServer((socket) => {
  socket.write('220 fake ESMTP\r\n');
  let buffer = '';
  let isData = false;
  let auth = 0; // lines of AUTH LOGIN still to come
  let raw = '';
  let to = [];
  socket.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    let end;
    while ((end = buffer.indexOf('\r\n')) >= 0) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      if (isData) {
        if (line === '.') {
          isData = false;
          mails.push(parse(raw, to.join(', ')));
          raw = '';
          to = [];
          socket.write('250 OK\r\n');
        } else raw += (line.startsWith('..') ? line.slice(1) : line) + '\n';
        continue;
      }
      if (auth) {
        auth--;
        socket.write(auth ? '334 UGFzc3dvcmQ6\r\n' : '235 OK\r\n');
        continue;
      }
      const verb = line.slice(0, 4).toUpperCase();
      if (verb === 'EHLO') socket.write('250-fake\r\n250-AUTH PLAIN LOGIN\r\n250 8BITMIME\r\n');
      else if (verb === 'HELO') socket.write('250 fake\r\n');
      else if (/^AUTH PLAIN \S/i.test(line)) socket.write('235 OK\r\n');
      else if (/^AUTH PLAIN$/i.test(line)) (auth = 1), socket.write('334 \r\n');
      else if (/^AUTH LOGIN$/i.test(line)) (auth = 2), socket.write('334 VXNlcm5hbWU6\r\n');
      else if (verb === 'RCPT') to.push(/<([^>]*)>/.exec(line)?.[1] ?? ''), socket.write('250 OK\r\n');
      else if (verb === 'DATA') (isData = true), socket.write('354 Go on\r\n');
      else if (verb === 'QUIT') socket.end('221 Bye\r\n');
      else socket.write('250 OK\r\n');
    }
  });
  socket.on('error', () => {});
}).listen(4668, '127.0.0.1');

http.createServer((_, res) => {
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(mails));
}).listen(4669, '127.0.0.1');
