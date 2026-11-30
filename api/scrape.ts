/**
 * LondonFlat — Independent Agency Scraper
 *
 * POST /api/scrape
 *   body: { agency: string, url: string, sitemap?: string, limit?: number, persist?: boolean }
 *
 * Pulls active property listings DIRECTLY from an independent estate agency's
 * own public website (no portals, no third-party APIs). Discovery via sitemap.xml
 * (or list-page links), extraction via schema.org JSON-LD + OpenGraph/meta tags,
 * filtered to Greater London postcodes, deduplicated by source URL.
 *
 * Read-only scraping needs no credential at all. persist=true writes, so it
 * needs either `Authorization: Bearer <admin access token>` (primary — the write
 * runs on the signed-in administrator's own session) or the optional
 * SUPABASE_SERVICE_ROLE_KEY for server-to-server calls.
 *
 * Persist upserts into feed_listings keyed on (agency_id, external_id=source_url),
 * so a price/image change updates rather than duplicates.
 */
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// ─── Credentials: the administrator's own session ───────────────────────────
// Inlined on purpose. Vercel compiles each api/*.ts to ESM without rewriting
// relative specifiers, so importing ../server/supabaseAdmin crashed the function
// at load time (ERR_MODULE_NOT_FOUND -> FUNCTION_INVOCATION_FAILED) before the
// handler ever ran. Vercel functions must import npm packages only.

const PROJECT_REF = 'qpmgaejnvxgrzrdxpitt';
const DEFAULT_SUPABASE_URL = `https://${PROJECT_REF}.supabase.co`;

/**
 * The publishable (anon) key. Public by design — it is the same value already
 * shipped in src/db/supabaseClient.ts. It only identifies the project to
 * PostgREST and is never enough to write on its own.
 */
const DEFAULT_PUBLISHABLE_KEY = 'sb_publishable_sowtXiQPWwwvygDiLFfPbg_UV7OXpS2';

/** Message returned when no credential that can write is available. */
const NOT_CONFIGURED_MESSAGE = 'administrator session required';

const NOT_CONFIGURED_DETAIL =
  'Sign in at /admin and retry: persisting scraped listings runs on the ' +
  'administrator’s own session (Authorization: Bearer <access token>). ' +
  'SUPABASE_SERVICE_ROLE_KEY is optional and only needed for server-to-server ' +
  'or cron calls. Read-only scraping (persist: false) needs no credential.';

function supabaseUrl(): string {
  // The hosting project's SUPABASE_URL may still name a retired project, and a
  // token issued by this project is rejected there (401), which made every
  // admin session look unauthorised. Only honour the variable when it is this
  // project; otherwise use the canonical URL.
  const env = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  return env.includes(PROJECT_REF) ? env : DEFAULT_SUPABASE_URL;
}

function getPublishableKey(): string {
  // Pinned on purpose: an env key left over from a retired project is not
  // accepted by this project's PostgREST. This key is public either way.
  return DEFAULT_PUBLISHABLE_KEY;
}

/**
 * The service-role key, or null when the environment does not define it.
 * SUPABASE_SERVICE_ROLE_KEY is the documented name; SUPABASE_SECRET_KEY is
 * accepted as a fallback for hosts that use the newer naming.
 */
function getServiceRoleKey(): string | null {
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    '';
  const trimmed = key.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Create a service-role client. Call this INSIDE a request handler, never at
 * module scope, so the key is resolved per invocation.
 *
 * Returns null when the key is absent. This is the OPTIONAL path; when it is
 * absent the caller uses the administrator's session instead, and never falls
 * back to the publishable key for writes.
 */
function createServiceClient(): SupabaseClient | null {
  const key = getServiceRoleKey();
  if (!key) return null;

  return createClient(supabaseUrl(), key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

/** `Authorization: Bearer <jwt>` → the token, or null. */
function getBearerToken(req: VercelRequest): string | null {
  const header = req.headers['authorization'];
  const raw = Array.isArray(header) ? header[0] : header;
  if (!raw) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(String(raw).trim());
  return match ? match[1] : null;
}

/** Read `sub` out of a JWT payload without verifying it (PostgREST verifies). */
function jwtSubject(token: string): string | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(
      Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')
    );
    return typeof payload?.sub === 'string' && payload.sub ? payload.sub : null;
  } catch {
    return null;
  }
}

/**
 * True only when the token resolves, through PostgREST as that user, to exactly
 * one user_profiles row with role = 'admin'.
 */
async function isAdminSession(token: string): Promise<boolean> {
  const sub = jwtSubject(token);
  if (!sub) return false;
  try {
    const res = await fetch(
      `${supabaseUrl()}/rest/v1/user_profiles?select=role&id=eq.${encodeURIComponent(sub)}`,
      {
        headers: {
          apikey: getPublishableKey(),
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(15000),
      }
    );
    if (!res.ok) return false;
    const rows = await res.json();
    return Array.isArray(rows) && rows.length === 1 && rows[0]?.role === 'admin';
  } catch {
    return false;
  }
}

/** A client that writes as the administrator whose token this is. */
function createSessionClient(token: string): SupabaseClient {
  return createClient(supabaseUrl(), getPublishableKey(), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
}


// ─── Greater London postcode filter ───────────────────────────────────────
const CORE_LONDON = ['EC', 'WC', 'E', 'N', 'NW', 'SE', 'SW', 'W'];
const OUTER_LONDON = ['BR', 'CR', 'DA', 'EN', 'HA', 'IG', 'KT', 'RM', 'SM', 'TW', 'UB', 'WD'];

function normalizePostcode(pc: string): string {
  return pc.replace(/\s+/g, '').toUpperCase();
}
function postcodeArea(pc: string): string | null {
  const m = normalizePostcode(pc).match(/^([A-Z]{1,2})\d/);
  return m ? m[1] : null;
}
function isGreaterLondon(pc: string | null | undefined): boolean {
  if (!pc) return false;
  const area = postcodeArea(pc);
  if (!area) return false;
  return CORE_LONDON.includes(area) || OUTER_LONDON.includes(area);
}
function firstPostcode(...vals: (string | null | undefined)[]): string | null {
  const re = /\b(GIR\s?0AA|[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2})\b/gi;
  for (const v of vals) {
    if (!v) continue;
    const m = String(v).match(re);
    if (m) return m[0];
  }
  return null;
}

// ─── JSON-LD extraction ───────────────────────────────────────────────────
function extractJsonLd(html: string): Record<string, any>[] {
  const out: Record<string, any>[] = [];
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    try {
      const parsed = JSON.parse(m[1]);
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      out.push(...arr);
    } catch {
      /* skip malformed */
    }
  }
  return out;
}

function metaContent(html: string, prop: string): string | null {
  const re = new RegExp(
    `<meta[^>]+(?:property|name)=["']${prop}["'][^>]+content=["']([^"']*)["']|<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${prop}["']`,
    'i'
  );
  const m = html.match(re);
  return m ? (m[1] || m[2]) : null;
}

function ogImage(html: string): string | null {
  return metaContent(html, 'og:image') || metaContent(html, 'twitter:image');
}

function pickImages(jsonld: any, html: string): string[] {
  const imgs: string[] = [];
  const candidates: any[] = Array.isArray(jsonld.image)
    ? jsonld.image
    : jsonld.image
      ? [jsonld.image]
      : [];
  for (const c of candidates) {
    if (typeof c === 'string') imgs.push(c);
    else if (c && typeof c === 'object' && c.url) imgs.push(c.url);
  }
  const og = ogImage(html);
  if (og && !imgs.includes(og)) imgs.push(og);
  return imgs.filter((u) => u && u.startsWith('http'));
}

function pickPrice(jsonld: any, html: string): number | null {
  const val =
    jsonld?.offers?.price ??
    jsonld?.price ??
    jsonld?.priceSpecification?.price ??
    jsonld?.offers?.priceSpecification?.price ??
    metaContent(html, 'og:price:amount') ??
    metaContent(html, 'product:price:amount');
  if (val == null) return null;
  const n = parseFloat(String(val).replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}

function pickTitle(jsonld: any, html: string): string {
  return (
    jsonld?.name ||
    jsonld?.headline ||
    metaContent(html, 'og:title') ||
    (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').trim() ||
    ''
  );
}

function pickDescription(jsonld: any, html: string): string {
  return (
    jsonld?.description ||
    metaContent(html, 'og:description') ||
    metaContent(html, 'description') ||
    ''
  );
}

function pickAddressPostcode(jsonld: any, html: string): string | null {
  const fromLd =
    jsonld?.address?.postalCode ||
    jsonld?.address?.postCode ||
    jsonld?.address?.postal_code ||
    null;
  return firstPostcode(fromLd, jsonld?.name, jsonld?.description, html);
}

// ─── Property-page detection for link discovery ───────────────────────────
const PROPERTY_HINT = /(property|properties|letting|lettings|rent|rental|for-sale|sale|flat|apartment|house|room|studio|to-let|buy)/i;

// ─── Per-listing extraction ───────────────────────────────────────────────
interface ScrapedListing {
  external_id: string;
  source_url: string;
  title: string;
  description: string;
  price: number | null;
  images: string[];
  postcode: string | null;
  borough: string | null;
  is_london: boolean;
}

function extractListing(html: string, url: string): ScrapedListing {
  const jsonlds = extractJsonLd(html);
  const types = ['RealEstateListing', 'Apartment', 'House', 'Residence', 'Product', 'Offer'];
  let ld: any = jsonlds.find((j) => {
    const t = j['@type'];
    return (Array.isArray(t) ? t : [t]).some((x: string) => types.includes(x));
  }) || jsonlds[0] || {};

  const postcode = pickAddressPostcode(ld, html);

  return {
    external_id: url,
    source_url: url,
    title: pickTitle(ld, html),
    description: pickDescription(ld, html),
    price: pickPrice(ld, html),
    images: pickImages(ld, html),
    postcode,
    borough: ld?.address?.addressLocality || ld?.address?.addressRegion || null,
    is_london: isGreaterLondon(postcode),
  };
}

// ─── Discovery ────────────────────────────────────────────────────────────
async function fetchText(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: { 'user-agent': 'LondonFlatBot/1.0 (+https://www.londonflat.uk)' },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.text();
}

async function discoverUrls(siteUrl: string, sitemapUrl?: string): Promise<string[]> {
  let xml = '';
  try {
    xml = await fetchText(sitemapUrl || new URL('/sitemap.xml', siteUrl).toString());
  } catch {
    // fall through to list-page discovery
  }
  if (xml) {
    const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/gi)].map((m) => m[1].trim());
    const props = locs.filter((u) => PROPERTY_HINT.test(u));
    if (props.length) return props;
  }
  // List-page link discovery
  const html = await fetchText(siteUrl);
  const hrefs = [...html.matchAll(/<a[^>]+href=["']([^"']+)["'][^>]*>/gi)].map((m) => m[1]);
  return hrefs
    .map((h) => {
      try {
        return new URL(h, siteUrl).toString();
      } catch {
        return null;
      }
    })
    .filter((u): u is string => !!u && PROPERTY_HINT.test(u));
}

// ─── Supabase persist (upsert — update on price/image change) ─────────────
// Writes run as the signed-in administrator whose bearer token was supplied, so
// the admin RLS policies on agency_feeds / feed_listings apply. The publishable
// key alone never writes.

async function resolveAgencyFeedId(
  client: SupabaseClient,
  agencyName: string,
  siteUrl: string
): Promise<string> {
  const { data: existing } = await client
    .from('agency_feeds')
    .select('id')
    .eq('agency_name', agencyName)
    .maybeSingle();
  if (existing?.id) return existing.id as string;

  const { data: created, error } = await client
    .from('agency_feeds')
    .insert({ agency_name: agencyName, feed_url: siteUrl, feed_type: 'json', tier: 'standard' })
    .select('id')
    .single();
  if (error || !created) {
    throw new Error(`Could not register a feed for ${agencyName}: ${error?.message || 'unknown error'}`);
  }
  return created.id as string;
}

async function persistListings(
  client: SupabaseClient,
  agencyName: string,
  siteUrl: string,
  listings: ScrapedListing[]
): Promise<number> {
  const agencyFeedId = await resolveAgencyFeedId(client, agencyName, siteUrl);
  let persisted = 0;
  for (const l of listings) {
    const row = {
      agency_id: agencyFeedId,
      external_id: l.source_url,
      source: 'website-scrape',
      feed_type: 'json',
      property_data: {
        title: l.title,
        description: l.description,
        price: l.price,
        images: l.images,
        postcode: l.postcode,
        borough: l.borough,
      },
      borough: l.borough,
      price: l.price,
      images: l.images,
      status: 'available',
      last_synced_at: new Date().toISOString(),
    };
    const { error } = await client
      .from('feed_listings')
      .upsert(row, { onConflict: 'agency_id,external_id' });
    if (!error) persisted++;
  }
  return persisted;
}

// ─── Handler ──────────────────────────────────────────────────────────────
export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') return res.status(200).end();
    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'POST only' });
    }

    const { agency, url, sitemap, limit = 20, persist = false } = req.body || {};
    if (!agency || !url) {
      return res.status(400).json({ error: 'agency and url are required' });
    }

    try {
      const urls = (await discoverUrls(url, sitemap)).slice(0, Math.min(limit, 50));
      const listings: ScrapedListing[] = [];
      for (const u of urls) {
        try {
          const html = await fetchText(u);
          listings.push(extractListing(html, u));
        } catch {
          /* skip unreachable page */
        }
      }

      // Deduplicate by source URL (in-run)
      const seen = new Set<string>();
      const deduped = listings.filter((l) => {
        if (seen.has(l.source_url)) return false;
        seen.add(l.source_url);
        return true;
      });

      // Greater London filter
      const london = deduped.filter((l) => l.is_london);

      let persisted = 0;
      if (persist) {
        // Fail closed: persisting needs the administrator's session (primary) or
        // the optional service key. Read-only scraping works without either, so
        // an agency can preview a feed before it is wired.
        const bearer = getBearerToken(req);
        let client: SupabaseClient;
        if (bearer) {
          if (!(await isAdminSession(bearer))) {
            return res.status(403).json({ error: NOT_CONFIGURED_MESSAGE, persisted: 0 });
          }
          client = createSessionClient(bearer);
        } else {
          const service = createServiceClient();
          if (!service) {
            return res.status(401).json({
              error: NOT_CONFIGURED_MESSAGE,
              detail: NOT_CONFIGURED_DETAIL,
              persisted: 0,
            });
          }
          client = service;
        }
        persisted = await persistListings(client, agency, url, london);
      }

      return res.status(200).json({
        agency,
        discovered: urls.length,
        scraped: deduped.length,
        london_count: london.length,
        persisted,
        results: london,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'scrape failed' });
    }
  } catch (err: any) {
    // Never let a crash surface as an opaque FUNCTION_INVOCATION_FAILED.
    return res.status(500).json({ error: String(err && err.message || err) });
  }
}
