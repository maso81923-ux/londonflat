/**
 * LondonFlat Feed Ingestion API Endpoint
 * 
 * POST /api/ingest — Ingest feed data (XML or JSON) with API key auth
 * GET  /api/ingest?feed_id=...&status — Return feed sync status
 * 
 * This is a Vercel serverless function. Deploy auto-detects files in /api.
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { XMLParser } from 'fast-xml-parser';

// ─── Server-side service client ─────────────────────────────────────────────
// Inlined on purpose. Vercel compiles each api/*.ts to ESM without rewriting
// relative specifiers, so importing ../server/supabaseAdmin crashed the function
// at load time (ERR_MODULE_NOT_FOUND -> FUNCTION_INVOCATION_FAILED) before the
// handler ever ran. Vercel functions must import npm packages only.
//
// The key is read from process.env at call time, so it is never inlined into
// client code and never committed to the repo. This client bypasses RLS, which
// is why feed_listings / agency_feeds can be written here but not in a browser.

const DEFAULT_SUPABASE_URL = 'https://qpmgaejnvxgrzrdxpitt.supabase.co';

/** Message returned when the server key has not been configured. */
const NOT_CONFIGURED_MESSAGE = 'feed ingestion not configured';

const NOT_CONFIGURED_DETAIL =
  'Set SUPABASE_SERVICE_ROLE_KEY in the hosting environment (Vercel → Settings → ' +
  'Environment Variables) to enable feed ingestion. It is never committed to the repo.';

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

function isIngestionConfigured(): boolean {
  return getServiceRoleKey() !== null;
}

/**
 * Create a service-role client. Call this INSIDE a request handler, never at
 * module scope, so the key is resolved per invocation.
 *
 * Returns null when the key is absent — callers must then fail closed with a
 * 503 and must not fall back to the publishable key.
 */
function createServiceClient(): SupabaseClient | null {
  const key = getServiceRoleKey();
  if (!key) return null;

  const url = (process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL).trim();

  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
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
      const apiKey = req.headers['x-api-key'] as string || req.headers['authorization']?.replace('Bearer ', '') || '';

      if (!apiKey) {
        return res.status(401).json({ error: 'Missing API key. Provide an X-API-Key header.' });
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

      // ─── Persist through the server-side service-role client ─────────────────
      // feed_listings / agency_feeds are RLS-protected: the publishable key can no
      // longer write them, and the key must never reach the browser. Fail closed
      // when the server key is absent rather than falling back to the anon key.
      const client = createServiceClient();
      if (!client) {
        return res.status(503).json({
          error: NOT_CONFIGURED_MESSAGE,
          detail: NOT_CONFIGURED_DETAIL,
          imported: 0,
        });
      }

      // The API key is the agency's subscription credential: it identifies the
      // registered feed row the listings belong to.
      const { data: feed, error: feedError } = await client
        .from('agency_feeds')
        .select('id, agency_name, is_active')
        .eq('api_key', apiKey)
        .maybeSingle();

      if (feedError) {
        return res.status(500).json({ error: `Feed lookup failed: ${feedError.message}`, imported: 0 });
      }
      if (!feed) {
        return res.status(403).json({ error: 'Invalid API key: no registered agency feed matches this key', imported: 0 });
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
