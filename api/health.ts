/**
 * LondonFlat — GET /api/health
 *
 * A diagnostic endpoint that proves the serverless runtime can load its
 * dependencies and tells us exactly what production is able to do.
 *
 * No relative imports: Vercel compiles each api/*.ts to ESM without rewriting
 * relative specifiers, so anything outside this directory crashes the function
 * at load time. npm packages only.
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    if (req.method !== 'GET') {
      return res.status(405).json({ ok: false, error: 'Method not allowed. Use GET.' });
    }

    const serviceKey = (
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.SUPABASE_SECRET_KEY ||
      ''
    ).trim();
    const supabaseUrl = (process.env.SUPABASE_URL || '').trim();

    // A real import, not a guess: this is what tells us whether the function
    // can actually load the Supabase client in this runtime.
    let supabaseClientLoaded = false;
    try {
      const mod = await import('@supabase/supabase-js');
      supabaseClientLoaded = typeof mod.createClient === 'function';
    } catch {
      supabaseClientLoaded = false;
    }

    return res.status(200).json({
      ok: true,
      node: process.version,
      runtime: 'vercel-node',
      hasServiceKey: serviceKey.length > 0,
      hasSupabaseUrl: supabaseUrl.length > 0,
      supabaseClientLoaded,
      time: new Date().toISOString(),
    });
  } catch (err: any) {
    return res.status(500).json({ ok: false, error: String(err && err.message || err) });
  }
}
