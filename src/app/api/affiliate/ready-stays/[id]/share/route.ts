import { NextResponse } from "next/server";

import { createSupabaseServerClient } from "@/lib/supabase-server";
import { getAffiliateForUser, isActiveAffiliateStatus } from "@/lib/affiliates";
import { GET as getPublicReadyStayShare } from "@/app/api/ready-stays/[id]/share/route";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string }> | { id: string } }) {
  const { id } = await context.params;
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in to share this Ready Stay." }, { status: 401 });
  const affiliate = await getAffiliateForUser(user.id, user.email);
  if (!affiliate || !isActiveAffiliateStatus(affiliate.status) || !affiliate.slug) {
    return NextResponse.json({ error: "An active affiliate account is required." }, { status: 403 });
  }

  const publicUrl = new URL(`/api/ready-stays/${encodeURIComponent(id)}/share`, request.url);
  publicUrl.searchParams.set("ref", affiliate.slug);
  return getPublicReadyStayShare(new Request(publicUrl), { params: { id } });
}
