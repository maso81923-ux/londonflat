/**
 * LondonFlat Feed Sync Engine
 *
 * GET /api/sync — Sync every active feed registered in agency_feeds
 * GET /api/sync?feed_id=<uuid> — Sync one registered feed
 *
 * Auth: `Authorization: Bearer <admin access token>`. The token is checked
 * against public.user_profiles (role must be 'admin') and then used for the
 * writes, so the admin RLS policies apply — the sync runs on the signed-in
 * administrator's own permission and needs no hosting key.
 *
 * SUPABASE_SERVICE_ROLE_KEY stays supported as the optional server-to-server /
 * cron path (read from process.env inside the handler, never committed).
 * Without either credential the endpoint fails closed with a 401.
 *
 * This is a Vercel serverless function designed to be called on a schedule
 * (e.g. a Vercel Cron Job every 15 minutes, or triggered manually).
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { XMLParser } from 'fast-xml-parser';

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
  'Sign in at /admin and retry: feed sync runs on the administrator’s own ' +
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


// ─── Homedata feed parser (inlined from src/db/feedParser.ts) ───────────────
// Same reason as above: no imports from outside api/. These are pure
// string/HTTP helpers — no React, no browser APIs. src/db/feedParser.ts is left
// untouched because the browser bundle may still use it.

interface HomedataProperty {
  property_id: string;
  title: string;
  description: string;
  price: number;
  price_type: 'pcm' | 'sale_price' | 'asking_price';
  deposit?: number;
  address_line1: string;
  address_line2?: string;
  city: string;
  borough?: string;
  postcode: string;
  property_type: 'flat' | 'house' | 'studio' | 'room' | 'maisonette';
  bedrooms: number;
  bathrooms: number;
  available_date: string;
  bills_included: boolean;
  features?: string[];
  images?: string[];
  latitude?: number;
  longitude?: number;
  status: 'available' | 'under_offer' | 'sold' | 'let_agreed';
}

interface FeedImportResult {
  imported: number;
  failed: number;
  errors: string[];
}

/**
 * Extract api_key from a feed URL query string.
 * Returns the clean URL (api_key stripped) and the extracted key.
 */
function parseFeedUrl(feedUrl: string): { cleanUrl: string; apiKey: string | null } {
  try {
    const url = new URL(feedUrl);
    const apiKey = url.searchParams.get('api_key');
    url.searchParams.delete('api_key');
    return { cleanUrl: url.toString(), apiKey };
  } catch {
    return { cleanUrl: feedUrl, apiKey: null };
  }
}

function validateHomedataProperty(property: HomedataProperty): string | null {
  if (!property.title || typeof property.title !== 'string') return 'Missing or invalid title';
  if (!property.price || typeof property.price !== 'number' || property.price <= 0) return 'Missing or invalid price';
  if (!property.address_line1) return 'Missing address';
  if (!property.postcode) return 'Missing postcode';
  if (!property.bedrooms || property.bedrooms < 1) return 'Missing or invalid bedroom count';
  return null;
}

async function fetchHomedataFeed(endpoint: string, apiKey: string): Promise<HomedataProperty[]> {
  const response = await fetch(endpoint, {
    method: 'GET',
    headers: {
      'Accept': 'application/json',
      'Authorization': 'Api-Key ' + apiKey,
      'User-Agent': 'LondonFlat/1.0 (Feed Importer)',
    },
    signal: AbortSignal.timeout(30000),
  });

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new Error('Homedata API authentication failed. Check your API key.');
    }
    if (response.status === 429) {
      throw new Error('Homedata API rate limit exceeded. Try again later.');
    }
    throw new Error(`Homedata API error: HTTP ${response.status}`);
  }

  const data = await response.json();
  if (!Array.isArray(data)) {
    if (data?.properties && Array.isArray(data.properties)) return data.properties;
    if (data?.data && Array.isArray(data.data)) return data.data;
    if (data?.listings && Array.isArray(data.listings)) return data.listings;
    throw new Error('Unexpected API response format: expected an array of properties');
  }
  return data as HomedataProperty[];
}

/**
 * Fetch and validate a Homedata UK feed.
 */
async function parseAndValidateFeed(
  endpoint: string,
  apiKey: string
): Promise<{ properties: HomedataProperty[]; result: FeedImportResult }> {
  const result: FeedImportResult = { imported: 0, failed: 0, errors: [] };
  let properties: HomedataProperty[];

  try {
    properties = await fetchHomedataFeed(endpoint, apiKey);
  } catch (err: any) {
    result.errors.push(`Feed fetch failed: ${err.message}`);
    return { properties: [], result };
  }

  if (properties.length === 0) {
    result.errors.push('Feed returned 0 properties — the agency may have no active listings.');
    return { properties: [], result };
  }

  const valid: HomedataProperty[] = [];
  for (const property of properties) {
    const validationError = validateHomedataProperty(property);
    if (validationError) {
      result.failed++;
      result.errors.push(`Property "${property.property_id || 'unknown'}" skipped: ${validationError}`);
    } else {
      valid.push(property);
    }
  }
  result.imported = valid.length;
  return { properties: valid, result };
}


const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  isArray: (name: string) => ['property', 'listing', 'image', 'feature'].includes(name),
});

// ─── Registered feeds (from agency_feeds) ───────────────────────────────────

interface FeedRow {
  id: string;
  agency_name: string;
  feed_url: string;
  feed_type: 'xml' | 'json';
  api_key: string | null;
  tier: string;
  is_active: boolean;
}

interface NormalisedProperty {
  external_id: string;
  title: string;
  description: string;
  price: number;
  borough: string | null;
  postcode: string | null;
  bedrooms: number;
  bathrooms: number;
  images: string[];
  features: string[];
  status: 'available' | 'under_offer' | 'sold' | 'rented';
}

interface SyncResult {
  feed_id: string;
  agency: string;
  type: 'xml' | 'json';
  imported: number;
  failed: number;
  errors: string[];
}

// ─── Mapping helpers ────────────────────────────────────────────────────────

function mapStatus(status?: string): NormalisedProperty['status'] {
  const s = (status || '').toLowerCase();
  if (s === 'under_offer' || s === 'under offer' || s === 'sold_stc') return 'under_offer';
  if (s === 'sold' || s === 'completed') return 'sold';
  if (s === 'let_agreed' || s === 'let agreed' || s === 'rented' || s === 'let') return 'rented';
  return 'available';
}

function mapJsonProperty(p: HomedataProperty): NormalisedProperty {
  return {
    external_id: String(p.property_id || ''),
    title: p.title || '',
    description: p.description || '',
    price: Number(p.price) || 0,
    borough: p.borough || p.city || null,
    postcode: p.postcode || null,
    bedrooms: Number(p.bedrooms) || 0,
    bathrooms: Number(p.bathrooms) || 0,
    images: Array.isArray(p.images) ? p.images : [],
    features: Array.isArray(p.features) ? p.features : [],
    status: mapStatus(p.status),
  };
}

function mapXmlProperty(raw: any): NormalisedProperty {
  return {
    external_id: String(raw.agent_ref || raw.property_id || raw.id || ''),
    title: raw.title || raw.display_address || '',
    description: raw.description || raw.summary || '',
    price: parseFloat(raw.price || raw.rent || '0') || 0,
    borough: raw.borough || raw.town || raw.city || null,
    postcode: raw.postcode || null,
    bedrooms: parseInt(raw.bedrooms) || 0,
    bathrooms: parseInt(raw.bathrooms) || 0,
    images: Array.isArray(raw.image)
      ? raw.image.map((img: any) => img.url || img)
      : (Array.isArray(raw.images) ? raw.images : []),
    features: Array.isArray(raw.feature) ? raw.feature : (Array.isArray(raw.features) ? raw.features : []),
    status: mapStatus(raw.status),
  };
}

function validateProperty(p: NormalisedProperty): string | null {
  if (!p.external_id) return 'Missing property reference';
  if (!p.title || typeof p.title !== 'string') return 'Missing title';
  if (!p.price || p.price <= 0) return 'Missing or invalid price';
  if (!p.bedrooms || p.bedrooms < 1) return 'Missing bedroom count';
  return null;
}

// ─── XML parsing (same feed detection as api/ingest.ts) ─────────────────────

function parseXmlProperties(xml: string): NormalisedProperty[] {
  const parsed = xmlParser.parse(xml);
  const root = parsed.property_data || parsed.properties || parsed.listings || parsed;

  let rawProperties: any[] = [];
  if (root.property) rawProperties = root.property;
  else if (root.listing) rawProperties = root.listing;
  else if (root.properties?.property) rawProperties = root.properties.property;
  else if (root.data) rawProperties = root.data;
  else {
    for (const key of Object.keys(root)) {
      if (Array.isArray(root[key]) && root[key].length > 0) {
        rawProperties = root[key];
        break;
      }
    }
  }

  return rawProperties.map(mapXmlProperty);
}

// ─── Per-feed sync ──────────────────────────────────────────────────────────

async function syncFeed(client: SupabaseClient, feed: FeedRow): Promise<SyncResult> {
  const base: SyncResult = {
    feed_id: feed.id,
    agency: feed.agency_name,
    type: feed.feed_type,
    imported: 0,
    failed: 0,
    errors: [],
  };

  const { cleanUrl, apiKey } = parseFeedUrl(feed.feed_url);
  const key = apiKey || feed.api_key || '';

  let properties: NormalisedProperty[];

  try {
    if (feed.feed_type === 'xml') {
      const response = await fetch(cleanUrl, {
        headers: {
          Accept: 'application/xml, text/xml, */*',
          Authorization: `Api-Key ${key}`,
          'User-Agent': 'LondonFlat-Sync/1.0',
        },
        signal: AbortSignal.timeout(30000),
      });
      if (!response.ok) {
        base.errors.push(`HTTP ${response.status}: ${response.statusText}`);
        return base;
      }
      properties = parseXmlProperties(await response.text());
    } else {
      const { properties: parsed, result } = await parseAndValidateFeed(cleanUrl, key);
      base.errors.push(...result.errors);
      base.failed += result.failed;
      properties = parsed.map(mapJsonProperty);
    }
  } catch (err: any) {
    base.errors.push(`Feed fetch failed: ${err.message}`);
    return base;
  }

  const now = new Date().toISOString();
  const rows = properties
    .filter((p) => {
      const validationError = validateProperty(p);
      if (validationError) {
        base.failed++;
        base.errors.push(`${p.external_id || p.title || 'unknown'}: ${validationError}`);
        return false;
      }
      return true;
    })
    .map((p) => ({
      agency_id: feed.id,
      external_id: p.external_id,
      source: `${feed.feed_type}-api-feed`,
      feed_type: feed.feed_type,
      property_data: p,
      status: p.status,
      borough: p.borough,
      price: p.price,
      bedrooms: p.bedrooms,
      images: p.images,
      last_synced_at: now,
    }));

  if (rows.length > 0) {
    const { error, count } = await client
      .from('feed_listings')
      .upsert(rows, { onConflict: 'agency_id,external_id', count: 'exact' });
    if (error) {
      base.errors.push(`Upsert failed: ${error.message}`);
      base.failed += rows.length;
    } else {
      base.imported = count ?? rows.length;
    }
  }

  if (base.errors.length === 0) {
    await client.from('agency_feeds').update({ last_sync_at: now }).eq('id', feed.id);
  }

  return base;
}

// ─── Handler ────────────────────────────────────────────────────────────────

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (req.method === 'OPTIONS') return res.status(200).end();

    if (req.method !== 'GET') {
      return res.status(405).json({ error: 'Method not allowed. Use GET to trigger sync.' });
    }

    // ─── Who is syncing? ──────────────────────────────────────────────────
    // Primary path: the signed-in administrator's own token — checked against
    // user_profiles, then used for the writes so the admin RLS policies apply.
    // Fallback: the optional service key for server-to-server / cron calls.
    // The publishable key alone never writes.
    const bearer = getBearerToken(req);
    let client: SupabaseClient;
    let authMode: 'admin-session' | 'service-key';

    if (bearer) {
      if (!(await isAdminSession(bearer))) {
        return res.status(403).json({ error: NOT_CONFIGURED_MESSAGE });
      }
      client = createSessionClient(bearer);
      authMode = 'admin-session';
    } else {
      const service = createServiceClient();
      if (!service) {
        return res.status(401).json({ error: NOT_CONFIGURED_MESSAGE, detail: NOT_CONFIGURED_DETAIL });
      }
      client = service;
      authMode = 'service-key';
    }

    const feedId = req.query.feed_id as string | undefined;

    let query = client
      .from('agency_feeds')
      .select('id, agency_name, feed_url, feed_type, api_key, tier, is_active');
    query = feedId ? query.eq('id', feedId) : query.eq('is_active', true);

    const { data: feeds, error } = await query;
    if (error) {
      return res.status(500).json({ error: `Could not load registered feeds: ${error.message}` });
    }

    const rows = (feeds || []) as FeedRow[];
    if (rows.length === 0) {
      return res.status(200).json({
        synced_at: new Date().toISOString(),
        auth: authMode,
        feeds_synced: 0,
        total_imported: 0,
        total_failed: 0,
        feeds: [],
        message: feedId ? 'No feed with that id' : 'No active feeds registered',
      });
    }

    const results: SyncResult[] = [];
    for (const feed of rows) {
      results.push(await syncFeed(client, feed));
    }

    return res.status(200).json({
      synced_at: new Date().toISOString(),
      auth: authMode,
      feeds_synced: results.length,
      total_imported: results.reduce((sum, r) => sum + r.imported, 0),
      total_failed: results.reduce((sum, r) => sum + r.failed, 0),
      feeds: results,
    });
  } catch (err: any) {
    // Never let a crash surface as an opaque FUNCTION_INVOCATION_FAILED.
    return res.status(500).json({ error: String(err && err.message || err) });
  }
}
