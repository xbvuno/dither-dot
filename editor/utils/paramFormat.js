export function capitalize(str) {
  return str.charAt(0).toUpperCase() + str.slice(1);
}

export function formatParamLabel(key, stripPrefix = '') {
  const base = stripPrefix ? key.replace(new RegExp(`^${stripPrefix}`), '') : key;
  return base.replace(/([A-Z])/g, ' $1').trim().toUpperCase();
}
