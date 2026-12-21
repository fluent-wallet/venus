function isWebProtocol(protocol: string): boolean {
  return protocol === 'https:' || protocol === 'http:';
}

export function isWebUrl(address: string): boolean {
  try {
    return isWebProtocol(new URL(address).protocol);
  } catch {
    return false;
  }
}

export function getUrlFromInput(input: string): string | null {
  const address = input.trim();
  if (!address) return null;

  try {
    const hasProtocol = /^[a-z][a-z\d+.-]*:\/\//i.test(address);
    const url = new URL(hasProtocol ? address : `https://${address}`);

    if (!isWebProtocol(url.protocol)) return null;
    // Only infer HTTPS for domain input; names and email addresses are not website addresses.
    if (!hasProtocol && (!url.hostname.includes('.') || url.username || url.password)) return null;

    return url.href;
  } catch {
    return null;
  }
}
