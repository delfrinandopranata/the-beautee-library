/** Time zones offered when an outlet is set up: the three of Indonesia first, then its neighbours. */
export const ZONES = ['Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura', 'Asia/Kuala_Lumpur', 'Asia/Singapore'];
export const place = (zone: string) => zone.split('/').at(-1)?.replaceAll('_', ' ') ?? zone;
