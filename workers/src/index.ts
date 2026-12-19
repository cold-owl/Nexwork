/**
 * Cloudflare Workers API entry point.
 *
 * Production deployment target: Cloudflare Workers + D1 + R2 + KV + Durable Objects.
 * For local sandbox preview inside AI Studio, the matching Express implementation
 * runs in /server.ts on port 3000 with identical route contracts and validation schemas.
 */
import type { Env } from './types';

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'x-content-type-options': 'nosniff',
    },
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname === '/api/health') {
      return json({
        status: 'ok',
        runtime: 'cloudflare-workers',
        bindings: {
          d1: Boolean(env.DB),
          r2: Boolean(env.ASSETS),
          kv: Boolean(env.CACHE),
          durableObjects: Boolean(env.PROJECT_PRESENCE),
          turnstile: Boolean(env.TURNSTILE_SECRET_KEY),
          githubOAuth: Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET),
        },
      });
    }

    if (pathname === '/api/projects' && request.method === 'GET') {
      const category = url.searchParams.get('category');
      const query = url.searchParams.get('q')?.trim();
      const sql = [
        'SELECT id, slug, owner_id, name, short_description, category, project_type, maturity_level, difficulty, license, accepting_contributors, beginners_welcome, repository_url, is_demo, last_activity_at, created_at',
        'FROM projects WHERE is_draft = 0',
      ];
      const params: unknown[] = [];

      if (category && category !== 'All') {
        sql.push('AND category = ?');
        params.push(category);
      }
      if (query) {
        sql.push('AND (name LIKE ? OR short_description LIKE ?)');
        params.push(`%${query}%`, `%${query}%`);
      }

      sql.push('ORDER BY last_activity_at DESC LIMIT 50');
      const result = await env.DB.prepare(sql.join(' ')).bind(...params).all();
      return json({ projects: result.results });
    }

    return json({ error: 'Not found', path: pathname }, 404);
  },
};

/**
 * Durable Object stub for Phase 5 real-time collaboration:
 * live project presence, active collaboration sessions, and live task updates.
 * Intentionally minimal in Phase 1.
 */
export class ProjectPresenceDO {
  async fetch(_request: Request): Promise<Response> {
    return json(
      {
        status: 'planned',
        phase: 5,
        message: 'Real-time presence sessions are scheduled for a later phase.',
      },
      501,
    );
  }
}
