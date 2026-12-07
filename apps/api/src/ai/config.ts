export function positiveInteger(name: string, fallback: number): number {
  const value = Number(process.env[name] ?? fallback);

  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }

  return value;
}

function isConcreteHttpUrl(url: URL): boolean {
  return (
    ['http:', 'https:'].includes(url.protocol) &&
    !url.username &&
    !url.password &&
    !url.hostname.includes('*')
  );
}

export function normalizeTargetUrl(value: string): string {
  const url = new URL(value);

  if (!isConcreteHttpUrl(url)) {
    throw new Error('Use a concrete HTTP(S) URL without credentials');
  }

  return url.toString();
}

export function isApprovedOrigin(url: URL, origins: string[]): boolean {
  if (!isConcreteHttpUrl(url)) return false;

  return origins.some(value => {
    const allowed = new URL(value);

    if (url.protocol !== allowed.protocol || url.port !== allowed.port)
      return false;
    if (!allowed.hostname.startsWith('*.'))
      return url.hostname === allowed.hostname;

    const suffix = allowed.hostname.slice(1);

    return url.hostname.endsWith(suffix) && url.hostname.length > suffix.length;
  });
}

export function approvedUrl(value: string, origins: string[]): string {
  const url = new URL(value);

  if (!isApprovedOrigin(url, origins)) {
    throw new Error('Target URL is outside the allowed origins for this run');
  }

  return url.toString();
}
