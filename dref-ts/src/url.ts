// The form of an address, as `java.net.URI` reads it, so that a browser and a server judge it alike.
// `new URL` is no help here: it repairs what it is given, such as a blank or a quote.

/** One character of an address: a plain one, one of `more`, an escape, or one beyond ASCII that is no blank. */
const character = (more: string): string =>
  `(?:[A-Za-z0-9_.!~*'()$,;:&=+\\-${more}]|%[0-9A-Fa-f]{2}|[^\\x00-\\x9f\\p{Z}])`;

const PATH = `/${character('@/')}*`;
const ANY = character('@/?\\[\\]');
const IPV6_HOST = `(?:${character('')}*@)?\\[(?<ipv6>[0-9A-Fa-f:.]+)(?:%[A-Za-z0-9_.]+)?\\](?::(?<port>[0-9]*))?`;

const HTTP_URL = new RegExp(
  '^[Hh][Tt][Tt][Pp][Ss]?:(?:' +
    // A host, or none when something follows: https://a.se/b?c
    `//(?:${character('@')}+|${IPV6_HOST}|(?=[/?#]))(?:${PATH})?(?:\\?${ANY}*)?` +
    // No host: https:/b?c
    `|(?!//)${PATH}(?:\\?${ANY}*)?` +
    // Neither: https:b
    `|(?!/)${ANY}+` +
    `)(?:#${ANY}*)?$`,
  'u'
);

/** The highest port that Java reads after an IPv6 address. After a name it reads any. */
const MAX_PORT = 2 ** 31 - 1;

/** Whether a text is an address that begins with `http:` or `https:`. */
export function isHttpUrl(text: string): boolean {
  const match = HTTP_URL.exec(text);
  if (!match) return false;
  const { ipv6, port } = match.groups!;
  return ipv6 === undefined || (isIpv6(ipv6) && Number(port ?? 0) <= MAX_PORT);
}

function isIpv6(address: string): boolean {
  try {
    return new URL(`http://[${address}]`) !== null;
  } catch {
    return false;
  }
}
