import {
  corsHeadersForRequest,
  handleCors,
  jsonResponse,
} from '../_shared/cors.ts';
import { parseInvoiceListRpc } from '../_shared/billing-invoices.ts';
import {
  assertOrgAdmin,
  createUserClient,
  requireUser,
} from '../_shared/supabase-clients.ts';

interface ListInvoicesBody {
  organization_id?: string;
  cursor?: string;
}

const PAGE_LIMIT = 24;

Deno.serve(async (req) => {
  const cors = handleCors(req);
  if (cors) return cors;

  try {
    if (req.method !== 'POST') {
      return jsonResponse({ error: 'method not allowed' }, 405);
    }

    const body = (await req.json()) as ListInvoicesBody;
    const organizationId = body.organization_id?.trim();
    const cursor = body.cursor?.trim() || undefined;

    if (!organizationId) {
      return jsonResponse({ error: 'missing organization_id' }, 400);
    }

    const userClient = createUserClient(req);
    const user = await requireUser(userClient);
    await assertOrgAdmin(userClient, organizationId, user.id);

    const { data, error } = await userClient.rpc('list_organization_invoices', {
      p_organization_id: organizationId,
      p_limit: PAGE_LIMIT,
      p_cursor: cursor ?? null,
    });

    if (error) {
      throw new Error(error.message);
    }

    return jsonResponse(parseInvoiceListRpc(data));
  } catch (err) {
    if (err instanceof Response) {
      return new Response(err.body, {
        status: err.status,
        headers: { ...corsHeadersForRequest(req), 'Content-Type': 'application/json' },
      });
    }
    console.error(err);
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'unknown error' },
      500,
    );
  }
});
