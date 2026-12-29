import { BlockList, isIP } from 'node:net';

/**
 * Whom a request came from. Straight from the network, it is who is connected: anyone could write the headers that
 * say otherwise. Through a proxy that HTTPS ends at, as Cloudflare's tunnel, Caddy or nginx, every request comes from
 * the proxy, and the proxy says whom it passes on: Cloudflare in CF-Connecting-IP, the others in X-Forwarded-For. Those
 * are believed only of a proxy on this computer, or of one named in TRUSTED_PROXIES, as `10.0.0.5, 10.1.0.0/16`.
 */

/** Without the IPv4 address in IPv6 that a socket may give. */
const plain = (address: string) => address.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '');

/** Whether a request from `address` is of a proxy whose headers are believed. None, as in tests, is this computer. */
export type Trusted = (address: string | undefined) => boolean;

/** The proxies of `list`, and this computer. What is not an address is said once and left out. */
export function trustedProxies(list = process.env.TRUSTED_PROXIES ?? '', warn: (message: string) => void = console.warn): Trusted {
  const trusted = new BlockList();
  trusted.addSubnet('127.0.0.0', 8, 'ipv4');
  trusted.addAddress('::1', 'ipv6');
  for (const entry of list.split(/[\s,]+/).filter(Boolean)) {
    const [address, bits, extra] = entry.split('/');
    const kind = isIP(address);
    const prefix = Number(bits);
    if (!kind || extra !== undefined || (bits !== undefined && !(Number.isInteger(prefix) && prefix >= 0 && prefix <= (kind === 4 ? 32 : 128)))) {
      warn(`TRUSTED_PROXIES: 주소가 아니어서 뺐습니다: ${entry}`);
      continue;
    }
    const type = kind === 4 ? 'ipv4' : 'ipv6';
    if (bits === undefined) trusted.addAddress(address, type);
    else trusted.addSubnet(address, prefix, type);
  }
  return (address) => {
    if (address === undefined) return true;
    const a = plain(address);
    const kind = isIP(a);
    return !!kind && trusted.check(a, kind === 4 ? 'ipv4' : 'ipv6');
  };
}

/**
 * The address of whoever sent a request that `remote` is connected by. Of X-Forwarded-For, which each proxy adds to,
 * the last one that is not a trusted proxy: those before it may be written by the sender.
 */
export function clientAddress(remote: string | undefined, header: (name: string) => string | undefined, isTrusted: Trusted): string | null {
  const from = remote === undefined ? undefined : plain(remote);
  if (!isTrusted(from)) return from ?? null;
  const cloudflare = header('cf-connecting-ip')?.trim();
  if (cloudflare && isIP(plain(cloudflare))) return plain(cloudflare);
  const chain = (header('x-forwarded-for') ?? '').split(',').map((a) => plain(a.trim())).filter((a) => isIP(a));
  for (let i = chain.length - 1; i >= 0; i--) if (!isTrusted(chain[i])) return chain[i];
  return chain[0] ?? from ?? null;
}
