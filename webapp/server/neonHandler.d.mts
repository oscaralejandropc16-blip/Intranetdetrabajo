export function executeDbRequest(body: any, dbUrl?: string): Promise<{ status: number; body: any }>;
export function handleDbHttpRequest(params: {
  method?: string;
  url?: string;
  body?: any;
  authHeader?: string;
  dbUrl?: string;
}): Promise<{ status: number; cacheControl?: string; vary?: string; body: any }>;
export function signSessionToken(payload: { username: string; role?: string; isAdmin?: boolean }, dbUrl?: string): string;
export function verifySessionToken(authHeader?: string, dbUrl?: string): { valid: boolean; user?: any };
export function executeFileGet(queryObj: { bucket?: string | null; path?: string | null }, dbUrl?: string): Promise<{
  status: number;
  contentType?: string;
  buffer?: Buffer;
  body?: string;
}>;
export function executeFilePost(body: any, dbUrl?: string): Promise<{ status: number; body: any }>;
