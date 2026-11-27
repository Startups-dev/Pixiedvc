import { Blob } from "node:buffer";
import { beforeEach, describe, expect, it, vi } from "vitest";

type TestUser = {id:string;email:string;app_metadata:{role?:string};user_metadata?:{role?:string}};
type TestStay = {rental_id:string;owner_id:string;reservation_proof_path:string|null};
type TestDocument = {rental_id:string;storage_path:string};
type TestRental = {owner_user_id:string};
type TestFallback = {storage_path:string};
type QueryChain = {select:()=>QueryChain;eq:()=>QueryChain;order:()=>QueryChain;limit:()=>QueryChain;maybeSingle:()=>Promise<{data:TestStay|TestDocument|TestRental|TestFallback|null;error:unknown}>};

const state = vi.hoisted(() => {
  process.env.ADMIN_EMAILS = "proof-test-admin@example.invalid";
  return { user: null as TestUser | null, role: "owner", profileError: null as unknown,
    stay: null as TestStay | null, document: null as TestDocument | null, rental: null as TestRental | null, fallback: null as TestFallback | null,
    guardedProfileAdmin: false, rpc: vi.fn(), download: vi.fn(), storageFrom: vi.fn(), from: vi.fn(), queryError: null as unknown };
});
vi.mock("@/lib/supabase-server", () => ({ createSupabaseServerClient: async () => ({
  auth: {getUser: async () => ({data:{user:state.user}})},
  from: () => ({select: () => ({eq: () => ({maybeSingle: async () => ({data:{role:state.role},error:state.profileError})})})}),
}) }));
vi.mock("@/lib/supabase-admin", () => ({ getSupabaseAdminClient: () => ({
  from: state.from, rpc:state.rpc, storage: {from:state.storageFrom},
}) }));
import { resolveRentalDocumentAccess } from "./rental-document-access";
import { parseRentalDocumentPath } from "./rental-document-path";
import { GET as downloadDocument } from "../app/api/rental-docs/[documentId]/route";
import { GET as downloadProof } from "../app/api/rental-docs/ready-stays/[readyStayId]/route";

const ownerId="11111111-1111-4111-8111-111111111111";
const otherId="22222222-2222-4222-8222-222222222222";
const rentalId="33333333-3333-4333-8333-333333333333";
const recordId="44444444-4444-4444-8444-444444444444";
const path=`owners/${ownerId}/rental-docs/${rentalId}/disney_confirmation_email/synthetic.pdf`;
beforeEach(() => {
  vi.clearAllMocks();state.guardedProfileAdmin=false;state.rpc.mockImplementation(async()=>({data:state.guardedProfileAdmin,error:state.profileError}));state.role="owner";state.profileError=null;state.queryError=null;
  state.user={id:ownerId,email:"owner@example.invalid",app_metadata:{}};
  state.rental={owner_user_id:ownerId};state.document={rental_id:rentalId,storage_path:path};
  state.stay={rental_id:rentalId,owner_id:ownerId,reservation_proof_path:path};state.fallback={storage_path:path};
  state.download.mockResolvedValue({data:new Blob(["synthetic-proof"],{type:"application/pdf"}),error:null});
  state.storageFrom.mockReturnValue({download:state.download});
  state.from.mockImplementation((table:string) => {
    const chain:QueryChain={select:()=>chain,eq:()=>chain,order:()=>chain,limit:()=>chain,
      maybeSingle:async()=>({data:table==="rentals"?state.rental:table==="ready_stays"?state.stay:state.stay?.reservation_proof_path===null?state.fallback:state.document,error:state.queryError})};return chain;
  });
});
describe("rental document authorization",()=>{
  it("rejects unauthenticated access before reading records or Storage",async()=>{
    state.user=null;expect((await resolveRentalDocumentAccess({documentId:recordId})).status).toBe(401);
    expect(state.from).not.toHaveBeenCalled();expect(state.download).not.toHaveBeenCalled();
  });
  it.each(["document","ready stay"])("denies another owner for %s",async kind=>{
    state.user!.id=otherId;
    expect((await resolveRentalDocumentAccess(kind==="document"?{documentId:recordId}:{readyStayId:recordId})).status).toBe(404);
    expect(state.download).not.toHaveBeenCalled();
  });
  it("allows the current owning user and uses only the fixed bucket and bound path",async()=>{
    expect((await resolveRentalDocumentAccess({documentId:recordId})).status).toBe(200);
    expect(state.storageFrom).toHaveBeenCalledWith("rental-docs");expect(state.download).toHaveBeenCalledWith(path);
  });
  it.each(["profile","app metadata","email"])("allows an authorized admin via %s",async kind=>{
    state.user!.id=otherId;
    if(kind==="profile")state.guardedProfileAdmin=true;
    if(kind==="app metadata")state.user!.app_metadata={role:"admin"};
    if(kind==="email")state.user!.email="proof-test-admin@example.invalid";
    expect((await resolveRentalDocumentAccess({readyStayId:recordId})).status).toBe(200);
  });
  it("does not trust an editable profile before the assignment guard is installed",async()=>{
    state.user!.id=otherId;state.role="admin";
    state.profileError={code:"PGRST202"};
    expect((await resolveRentalDocumentAccess({documentId:recordId})).status).toBe(404);
    expect(state.download).not.toHaveBeenCalled();
    expect(state.rpc).toHaveBeenCalledWith("rental_document_profile_admin",{p_user_id:otherId});
  });
  it("does not trust editable user metadata for admin access",async()=>{
    state.user!.id=otherId;state.user!.user_metadata={role:"admin"};
    expect((await resolveRentalDocumentAccess({documentId:recordId})).status).toBe(404);
  });
  it("supports the existing rental-document fallback for a Ready Stay",async()=>{
    state.stay!.reservation_proof_path=null;
    expect((await resolveRentalDocumentAccess({readyStayId:recordId})).status).toBe(200);
    expect(state.download).toHaveBeenCalledWith(path);
  });
  it.each([
    "https://example.invalid/private.pdf", "//example.invalid/private.pdf",
    path.replace("synthetic.pdf","../secret.pdf"),path.replace("synthetic.pdf","%2e%2e%2fsecret.pdf"),
    path.replace("synthetic.pdf","a\\secret.pdf"),path.replace(ownerId,otherId),path.replace(rentalId,otherId),
  ])("rejects a foreign or malformed reference without fetching it: %s",async badPath=>{
    state.document!.storage_path=badPath;
    expect((await resolveRentalDocumentAccess({documentId:recordId})).status).toBe(404);
    expect(state.download).not.toHaveBeenCalled();
  });
  it("rejects a mismatched Ready Stay owner or wrong proof type",async()=>{
    state.stay!.owner_id=otherId;
    expect((await resolveRentalDocumentAccess({readyStayId:recordId})).status).toBe(404);
    state.stay!.owner_id=ownerId;state.stay!.reservation_proof_path=path.replace("disney_confirmation_email","invoice");
    expect((await resolveRentalDocumentAccess({readyStayId:recordId})).status).toBe(404);
    expect(state.download).not.toHaveBeenCalled();
  });
  it("fails closed on authorization/data errors",async()=>{
    state.profileError={message:"synthetic backend failure"};
    expect((await resolveRentalDocumentAccess({documentId:recordId})).status).toBe(503);
    expect(state.download).not.toHaveBeenCalled();
  });
  it("serves bytes with no-store, attachment and no external bearer URL",async()=>{
    const response=await downloadDocument(new Request("http://localhost/test"),{params:Promise.resolve({documentId:recordId})});
    expect(response.status).toBe(200);expect(await response.text()).toBe("synthetic-proof");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("content-disposition")).toContain("attachment");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("location")).toBeNull();
  });
  it("returns generic failures without leaking stored references or storage errors",async()=>{
    state.download.mockRejectedValue(new Error("synthetic sensitive details"));
    const response=await downloadProof(new Request("http://localhost/test"),{params:Promise.resolve({readyStayId:recordId})});
    expect(response.status).toBe(503);expect(await response.text()).not.toMatch(/sensitive|owners\//);
  });
  it("treats unknown uploaded MIME types as an attachment with an inert extension",async()=>{
    state.download.mockResolvedValue({data:new Blob(["<script>bad()</script>"],{type:"text/html"}),error:null});
    const response=await downloadDocument(new Request("http://localhost/test"),{params:Promise.resolve({documentId:recordId})});
    expect(response.headers.get("content-type")).toBe("application/octet-stream");
    expect(response.headers.get("content-disposition")).toContain(".bin");
  });
  it("rejects invalid record IDs before privileged record lookups",async()=>{
    const response=await downloadProof(new Request("http://localhost/test"),{params:Promise.resolve({readyStayId:"https://example.invalid"})});
    expect(response.status).toBe(404);expect(state.from).not.toHaveBeenCalled();
  });
  it("validates path namespace and rejects URLs and extra segments",()=>{
    expect(parseRentalDocumentPath(path)).toMatchObject({ownerId,rentalId});
    expect(parseRentalDocumentPath(path+"/extra")).toBeNull();
    expect(parseRentalDocumentPath(path+"?token=example")).toBeNull();
  });
});
