/**
 * LondonFlat Feed Ingestion API Endpoint
 *
 * POST /api/ingest — Ingest feed data (XML or JSON)
 *   Auth: `Authorization: Bearer <admin access token>` (primary — runs on the
 *   signed-in administrator's own session) or `X-API-Key` for third-party
 *   agency feeds (needs the optional SUPABASE_SERVICE_ROLE_KEY).
 * GET  /api/ingest?feed_id=...&status — Return feed sync status
 *
 * This is a Vercel serverless function. Deploy auto-detects files in /api.
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { XMLParser } from 'fast-xml-parser';

// ─── Credentials: the administrator's own session ───────────────────────────
// Inlined on purpose. Vercel compiles each api/*.ts to ESM without rewriting
// relative specifiers, so importing ../server/supabaseAdmin crashed the function
// at load time (ERR_MODULE_NOT_FOUND -> FUNCTION_INVOCATION_FAILED) before the
// handler ever ran. Vercel functions must import npm packages only.
//
// Writes run on the SIGNED-IN ADMINISTRATOR'S session, not on a hosting key:
// the request carries `Authorization: Bearer <access token>`, that token is
// checked against public.user_profiles (role must be 'admin'), and the same
// token is then used for the writes so PostgREST evaluates the admin RLS
// policies. Nothing secret is stored in the hosting dashboard.
//
// SUPABASE_SERVICE_ROLE_KEY stays supported as the optional server-to-server /
// cron path. It is read from process.env at call time and never committed.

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
  'Sign in at /admin and retry: feed ingestion runs on the administrator’s own ' +
  'session (Authorization: Bearer <access token>). SUPABASE_SERVICE_ROLE_KEY is ' +
  'optional and only needed for server-to-server or cron calls.';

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


// In-memory store of registered feeds (serverless — resets on cold start)
// In production this should use a database
const REGISTERED_FEEDS: Record<string, { apiKey: string }> = {
  'demo-feed-001': { apiKey: 'lf_demo_key_2026' },
};

// ─── XML Parsing ───────────────────────────────────────────────────────────

interface ParsedProperty {
  external_id: string;
  title: string;
  description: string;
  price: number;
  deposit: number;
  address: string;
  borough: string;
  postcode: string;
  property_type: 'room' | 'entire_flat';
  bedrooms: number;
  bathrooms: number;
  available_date: string;
  bills_included: boolean;
  features: string[];
  images: string[];
  status: string;
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  isArray: (name: string) => ['property', 'listing', 'image', 'feature'].includes(name),
});

function parseXmlFeed(xml: string): ParsedProperty[] {
  const parsed = xmlParser.parse(xml);
  
  // Detect feed format from root element
  const root = parsed.property_data || parsed.properties || parsed.listings || parsed;
  
  // BLM Standard: root.property[]
  if (root.property) return root.property.map(mapBlmProperty);
  // Rightmove V3: root.listing[]
  if (root.listing) return root.listing.map(mapRmProperty);
  // Jupix: root.properties.property[]
  if (root.properties?.property) return root.properties.property.map(mapJupixProperty);
  // Reapit RPS: root.data[]
  if (root.data) return root.data.map(mapReapitProperty);
  
  // Generic fallback — try to find any array of property-like objects
  for (const key of Object.keys(root)) {
    if (Array.isArray(root[key]) && root[key].length > 0) {
      const first = root[key][0];
      if (first.title || first.property_id || first.reference) {
        return root[key].map((item: any) => mapGenericProperty(item, key));
      }
    }
  }
  
  throw new Error('Unrecognised XML feed format. Expected BLM, Rightmove V3, Jupix, or Reapit RPS structure.');
}

function mapBlmProperty(p: any): ParsedProperty {
  return {
    external_id: p.agent_ref || p.property_id || '',
    title: p.title || p.display_address || '',
    description: p.description || p.full_description || '',
    price: parseFloat(p.price) || 0,
    deposit: parseFloat(p.deposit) || 0,
    address: [p.address?.address_line_1, p.address?.address_line_2].filter(Boolean).join(', ') || p.display_address || '',
    borough: p.address?.city || p.address?.town || 'Greater London',
    postcode: p.address?.postcode || '',
    property_type: mapBlmType(p.property_type || p.type),
    bedrooms: parseInt(p.bedrooms) || 0,
    bathrooms: parseInt(p.bathrooms) || 0,
    available_date: p.available_date || p.available_from || new Date().toISOString(),
    bills_included: p.bills_included === 'true' || p.bills_included === true,
    features: Array.isArray(p.feature) ? p.feature : (p.features ? p.features.split(',') : []),
    images: Array.isArray(p.image) ? p.image.map((img: any) => img.url || img['@_url'] || img) : [],
    status: mapStatus(p.status || p.listing_status),
  };
}

function mapRmProperty(p: any): ParsedProperty {
  return {
    external_id: p.agent_ref || p['@_agent_ref'] || '',
    title: p.display_address || p.title || '',
    description: p.description || p.summary || '',
    price: parseFloat(p.price_information?.price) || parseFloat(p.price) || 0,
    deposit: parseFloat(p.price_information?.deposit) || 0,
    address: [p.address_line_1, p.address_line_2].filter(Boolean).join(', ') || p.display_address || '',
    borough: p.town || p.city || 'Greater London',
    postcode: p.postcode || '',
    property_type: p.property_type === 'room' ? 'room' : 'entire_flat',
    bedrooms: parseInt(p.bedrooms) || 0,
    bathrooms: parseInt(p.bathrooms) || 0,
    available_date: p.available_from_date || p.available_date || new Date().toISOString(),
    bills_included: false,
    features: Array.isArray(p.bullet_points) ? p.bullet_points : [],
    images: Array.isArray(p.media?.image) ? p.media.image.map((img: any) => img.url || img['@_url'] || img) : [],
    status: mapStatus(p.status || p.listing_status),
  };
}

function mapJupixProperty(p: any): ParsedProperty {
  return {
    external_id: p.reference || p.property_id || '',
    title: p.display_address || p.title || '',
    description: p.description || p.summary || '',
    price: parseFloat(p.rent) || parseFloat(p.price) || 0,
    deposit: parseFloat(p.deposit) || 0,
    address: [p.address_1, p.address_2].filter(Boolean).join(', ') || p.display_address || '',
    borough: p.town || p.city || 'Greater London',
    postcode: p.postcode || '',
    property_type: p.style === 'room' || p.style === 'studio' ? 'room' : 'entire_flat',
    bedrooms: parseInt(p.bedrooms) || 0,
    bathrooms: parseInt(p.bathrooms) || 0,
    available_date: p.available_date || p.available || new Date().toISOString(),
    bills_included: p.bills_inclusive === 'yes' || p.bills_included === true,
    features: Array.isArray(p.features?.feature) ? p.features.feature : [],
    images: Array.isArray(p.images?.image) ? p.images.image.map((img: any) => img.url || img) : [],
    status: mapStatus(p.status || p.listing_status),
  };
}

function mapReapitProperty(p: any): ParsedProperty {
  return {
    external_id: p.id || p.property_id || '',
    title: p.displayAddress || p.title || '',
    description: p.description || p.summary || '',
    price: parseFloat(p.letting?.rent) || parseFloat(p.price) || 0,
    deposit: parseFloat(p.letting?.deposit) || 0,
    address: [p.address?.line1, p.address?.line2].filter(Boolean).join(', ') || p.displayAddress || '',
    borough: p.address?.district || p.address?.town || 'Greater London',
    postcode: p.address?.postcode || '',
    property_type: p.type === 'room' || p.type === 'studio' ? 'room' : 'entire_flat',
    bedrooms: parseInt(p.bedrooms) || 0,
    bathrooms: parseInt(p.bathrooms) || 0,
    available_date: p.letting?.availableFrom || p.availableDate || new Date().toISOString(),
    bills_included: false,
    features: Array.isArray(p.features) ? p.features : [],
    images: Array.isArray(p.media?.photos) ? p.media.photos.map((img: any) => img.url || img) : [],
    status: mapStatus(p.status || p.letting?.status),
  };
}

function mapGenericProperty(p: any, _source: string): ParsedProperty {
  return {
    external_id: p.external_id || p.property_id || p.agent_ref || p.id || '',
    title: p.title || p.display_address || '',
    description: p.description || p.summary || '',
    price: parseFloat(p.price) || parseFloat(p.price_per_month) || 0,
    deposit: parseFloat(p.deposit) || 0,
    address: p.address || p.display_address || '',
    borough: p.borough || p.city || p.town || 'Greater London',
    postcode: p.postcode || '',
    property_type: (p.type === 'room' || p.property_type === 'room') ? 'room' : 'entire_flat',
    bedrooms: parseInt(p.bedrooms) || 0,
    bathrooms: parseInt(p.bathrooms) || 0,
    available_date: p.available_date || p.available_from || new Date().toISOString(),
    bills_included: p.bills_included === true || p.bills_included === 'true',
    features: Array.isArray(p.features) ? p.features : (Array.isArray(p.amenities) ? p.amenities : []),
    images: Array.isArray(p.images) ? p.images : [],
    status: mapStatus(p.status || p.listing_status),
  };
}

function mapBlmType(type: string): 'room' | 'entire_flat' {
  const t = (type || '').toLowerCase();
  return (t === 'room' || t === 'studio' || t === 'bedsit') ? 'room' : 'entire_flat';
}

function mapStatus(status: string): string {
  const s = (status || '').toLowerCase();
  if (s === 'under_offer' || s === 'under offer' || s === 'sold_stc') return 'under_offer';
  if (s === 'sold' || s === 'completed') return 'sold';
  if (s === 'let_agreed' || s === 'let agreed' || s === 'rented') return 'rented';
  return 'available';
}

// ─── JSON Parsing ───────────────────────────────────────────────────────────

function parseJsonFeed(body: any): ParsedProperty[] {
  const data = Array.isArray(body) ? body :
    body.properties || body.data || body.listings || body.property_data || 
    (body.property ? [body.property] : [body]);
  
  if (!Array.isArray(data)) throw new Error('JSON body must be an array of properties or contain a recognised key (properties, data, listings)');
  
  return data.map((item: any) => mapGenericProperty(item, 'json'));
}

// ─── API Handler ────────────────────────────────────────────────────────────

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    // CORS
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-API-Key');
  
    if (req.method === 'OPTIONS') return res.status(200).end();

    // GET: status check
    if (req.method === 'GET') {
      const feedId = req.query.feed_id as string;
      if (!feedId) {
        return res.status(400).json({ error: 'Missing feed_id query parameter' });
      }
      const feed = REGISTERED_FEEDS[feedId];
      if (!feed) {
        return res.status(404).json({ error: 'Feed not found' });
      }
      return res.status(200).json({
        feed_id: feedId,
        registered: true,
        last_sync: null, // populated by sync engine
        status: 'active',
      });
    }

    // POST: ingest
    if (req.method === 'POST') {
      const apiKeyHeader = (req.headers['x-api-key'] as string) || '';
      const bearer = getBearerToken(req);

      // ─── Who is writing? ────────────────────────────────────────────────
      // Primary path: a signed-in administrator's own token. It is checked
      // against user_profiles and then used for the writes, so the admin RLS
      // policies do the work — no hosting key involved.
      // Fallback: a registered agency's X-API-Key, which needs the optional
      // server-side service key because an agency has no user session.
      let client: SupabaseClient;
      let authMode: 'admin-session' | 'agency-api-key';

      if (bearer) {
        if (!(await isAdminSession(bearer))) {
          return res.status(403).json({ error: NOT_CONFIGURED_MESSAGE, imported: 0 });
        }
        client = createSessionClient(bearer);
        authMode = 'admin-session';
      } else {
        if (!apiKeyHeader) {
          return res.status(401).json({
            error: 'Missing API key. Provide an X-API-Key header, or sign in as an administrator and send Authorization: Bearer <access token>.',
            imported: 0,
          });
        }
        const service = createServiceClient();
        if (!service) {
          return res.status(503).json({
            error: 'feed ingestion not configured',
            detail: NOT_CONFIGURED_DETAIL,
            imported: 0,
          });
        }
        client = service;
        authMode = 'agency-api-key';
      }

      const contentType = req.headers['content-type'] || '';
      let properties: ParsedProperty[];
      let feedType: 'xml' | 'json' = 'json';

      try {
        if (contentType.includes('xml') || contentType.includes('application/xml') || 
            (typeof req.body === 'string' && req.body.trim().startsWith('<'))) {
          const xml = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
          properties = parseXmlFeed(xml);
          feedType = 'xml';
        } else {
          properties = parseJsonFeed(req.body);
        }
      } catch (err: any) {
        return res.status(422).json({ error: `Feed parsing failed: ${err.message}`, imported: 0 });
      }

      // ─── Which registered feed do these listings belong to? ─────────────
      // An agency API key identifies its own feed row. An administrator session
      // may name the feed explicitly with feed_id instead (and may still send
      // the agency key, in which case the key wins).
      const bodyFeedId =
        req.body && typeof req.body === 'object' && !Array.isArray(req.body)
          ? (req.body.feed_id || req.body.feedId)
          : undefined;
      const feedId = bodyFeedId || req.query.feed_id;

      if (!apiKeyHeader && !feedId) {
        return res.status(400).json({
          error: 'Provide an X-API-Key header, or a feed_id when using an administrator session.',
          imported: 0,
        });
      }

      let feedQuery = client
        .from('agency_feeds')
        .select('id, agency_name, is_active');
      feedQuery = apiKeyHeader
        ? feedQuery.eq('api_key', apiKeyHeader)
        : feedQuery.eq('id', String(feedId));

      const { data: feed, error: feedError } = await feedQuery.maybeSingle();

      if (feedError) {
        return res.status(500).json({ error: `Feed lookup failed: ${feedError.message}`, imported: 0 });
      }
      if (!feed) {
        return res.status(403).json({
          error: 'No registered agency feed matches this credential',
          imported: 0,
        });
      }
      if (feed.is_active === false) {
        return res.status(409).json({ error: `Feed for ${feed.agency_name} is inactive`, imported: 0 });
      }

      const now = new Date().toISOString();
      const rows = properties
        .filter(p => !!p.external_id)
        .map(p => ({
          agency_id: feed.id,
          external_id: p.external_id,
          source: 'xml-api-feed',
          feed_type: feedType,
          property_data: p,
          status: p.status,
          borough: p.borough || null,
          price: p.price || null,
          bedrooms: p.bedrooms || null,
          images: p.images || [],
          last_synced_at: now,
        }));

      let imported = 0;
      const failed = properties.length - rows.length;
      if (rows.length > 0) {
        const { error: upsertError, count } = await client
          .from('feed_listings')
          .upsert(rows, { onConflict: 'agency_id,external_id', count: 'exact' });
        if (upsertError) {
          return res.status(500).json({ error: `Feed import failed: ${upsertError.message}`, imported: 0 });
        }
        imported = count ?? rows.length;
      }

      await client.from('agency_feeds').update({ last_sync_at: now }).eq('id', feed.id);

      return res.status(200).json({
        feed_id: feed.id,
        agency: feed.agency_name,
        auth: authMode,
        imported,
        failed,
        properties: properties.slice(0, 5), // return first 5 for verification
        total: properties.length,
        message: `Imported ${imported} of ${properties.length} properties`,
      });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err: any) {
    // Never let a crash surface as an opaque FUNCTION_INVOCATION_FAILED.
    return res.status(500).json({ error: String(err && err.message || err) });
  }
}
