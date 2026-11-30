export function logTimeQuery(value: string | string[] | null | undefined) {
  const id = Array.isArray(value) ? value[0] : value;
  return id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
    ? '?logTime=' + encodeURIComponent(id)
    : '';
}
