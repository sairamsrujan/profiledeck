/** Records one diagnostics event: what happened and to which (page-side) name. */
export type Report = (kind: string, detail?: string) => void;

export type ApiStatus = 'patched' | 'absent' | 'not needed' | 'watched' | 'blocked for this profile' | 'unavailable';
