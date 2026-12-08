import "@testing-library/jest-dom/vitest";
import { act, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Manager, { type ReadyStayRow } from "./AdminReadyStaysManager";
import AlertRead from "../requests/AdminReservationAlertRead";
const mocks = vi.hoisted(() => ({ refresh: vi.fn(), fetch: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
const readState = vi.hoisted(() => ({ rows: [] as Array<{id: string; ready_stay_id: string; read_at: string | null}> }));
vi.mock("@/lib/admin-reservation-alerts-server", () => ({ getAdminReservationAlertContext: async () => ({ok:true,userId:"test-admin",client:{
 from: () => ({ update: (values: {read_at: string}) => ({eq: (column: string, id: string) => ({is: async () => {
  if(column !== "ready_stay_id") throw new Error("Unexpected alert source");
  readState.rows.filter(row=>row.ready_stay_id===id && row.read_at==null).forEach(row=>{row.read_at=values.read_at;});
  return {error:null};
 }})})})
}}) }));
import { POST as readAlert } from "../../api/admin/reservations/alerts/read/route";
const fixtures = [{
 id: '11111111-1111-4111-8111-111111111111', slug: 'local-test-stay', title: 'Synthetic test reservation', short_description: null,
 status: 'draft', verification_status: 'proof_uploaded', verification_submitted_at: '2026-11-20T10:00:00Z', verification_approved_at: null,
 verification_rejected_at: null, verification_review_notes: null, reservation_proof_path: 'local-proof', reservation_proof_name: 'test-confirmation.txt',
 reservation_proof_uploaded_at: '2026-11-20T10:00:00Z', reservation_proof_public_url: '/proof.txt',
 featured: false, priority: 0, sort_override: null, placement_home: true, placement_resort: true, placement_search: false,
 check_in: '2027-01-05', check_out: '2027-01-07', points: 26, sleeps: 4, image_url: null, badge: null, cta_label: null, href: null, expires_at: null,
 owner_id: '22222222-2222-4222-8222-222222222222', rental_id: 'rental-test', resort_id: 'resort-test', room_type: 'Deluxe Studio', calculator_view_code: 'S', view_label: 'Standard View',
 owner: {display_name: 'Alexandra Example Test Owner'}, season_type: 'normal', owner_price_per_point_cents: 2300, founding_bonus_per_point_cents: 200,
 guest_price_per_point_cents: 3000, original_guest_price_per_point_cents: null, price_reduced_at: null, created_at: '2026-11-20T10:00:00Z', updated_at: '2026-11-20T10:00:00Z',
 resorts: {name: "Disney’s Riviera Resort", slug: 'riviera-resort'}
}] as const;

const row = (patch: Partial<ReadyStayRow> = {}): ReadyStayRow => ({...fixtures[0], ...patch});
beforeEach(() => { vi.clearAllMocks(); vi.stubGlobal("fetch", mocks.fetch); mocks.fetch.mockResolvedValue({ok:true,json:async()=>({})}); });
afterEach(() => {vi.restoreAllMocks(); vi.unstubAllGlobals();});
function mount(patch: Partial<ReadyStayRow> = {}) { return render(<Manager rows={[row(patch)]} resorts={[]} />); }
function line(name: string){return within(screen.getByRole("row",{name:new RegExp(name)}));}
describe("compact admin Ready Stay review",()=>{
 it("shows the Founder regression amounts once, with each rate beside its total",()=>{
  mount();
  expect(screen.getByText("2 nights · 26 points")).toBeInTheDocument();
  expect(screen.getByText(/Alexandra Example Test Owner/)).toBeInTheDocument();
  expect(screen.getByText(/Founders Club · Bonus included/)).toBeInTheDocument();
  expect(screen.getByText(/Deluxe Studio · Standard View/)).toBeInTheDocument();
  for (const [label,rate,total] of [["Guest price","$30.00","$780.00"],["Owner base payout","$23.00","$598.00"],["Founders Club bonus","$2.00","$52.00"],["Total owner payout","$25.00","$650.00"],["Hanna margin before fees","$5.00","$130.00"]]) {
   expect(screen.getAllByRole("rowheader",{name:label})).toHaveLength(1);
   expect(line(label).getByText(rate)).toBeInTheDocument();expect(line(label).getByText(total)).toBeInTheDocument();
  }
  expect(screen.getByRole("article")).toHaveAttribute("id",`ready-stay-${row().id}`);
  expect(mocks.fetch).not.toHaveBeenCalled();
 });
 it("shows a non-Founder without a bonus row",()=>{
  mount({founding_bonus_per_point_cents:0});
  expect(screen.getByText("No Founders Club bonus for this stay")).toBeInTheDocument();
  expect(screen.queryByRole("rowheader",{name:"Founders Club bonus"})).not.toBeInTheDocument();
  expect(line("Total owner payout").getByText("$598.00")).toBeInTheDocument();
  expect(line("Hanna margin before fees").getByText("$182.00")).toBeInTheDocument();
 });
 it("uses recorded payout snapshots and derives the displayed margin rate from the same total",()=>{
  mount({status:"sold",owner_price_per_point_cents:2100,locked_owner_base_rate_per_point_cents:2300,locked_owner_founding_bonus_per_point_cents:200,locked_owner_total_rate_per_point_cents:2500,locked_owner_total_cents:65000});
  expect(line("Owner base payout").getByText("$598.00")).toBeInTheDocument();
  expect(line("Total owner payout").getByText("$650.00")).toBeInTheDocument();
  expect(line("Hanna margin before fees").getByText("$5.00")).toBeInTheDocument();
  expect(screen.queryByRole("button",{name:"Accept"})).not.toBeInTheDocument();
 });
 it("preserves the supplied proof access URL and handles missing owner/view/proof data",()=>{
  const v=mount(); const proof=screen.getByRole("link",{name:/View reservation proof/});
  expect(proof).toHaveAttribute("href","/proof.txt");expect(proof).toHaveAttribute("target","_blank");
  v.unmount();mount({owner:null,view_label:null,calculator_view_code:null,reservation_proof_public_url:null});
  expect(screen.getByText(new RegExp(row().owner_id))).toBeInTheDocument();
  expect(screen.getByText(/View not provided/)).toBeInTheDocument();
  expect(screen.getByText("Reservation proof unavailable")).toBeInTheDocument();
 });
 it("keeps keyboard review controls in order and sends the existing approval request only on action",async()=>{
  mount(); const user=userEvent.setup();
  screen.getByRole("link",{name:/View reservation proof/}).focus();
  await user.tab();expect(screen.getByRole("button",{name:"Accept"})).toHaveFocus();
  await user.tab();expect(screen.getByRole("button",{name:"Decline"})).toHaveFocus();
  expect(mocks.fetch).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button",{name:"Accept"}));
  expect(mocks.fetch).toHaveBeenCalledWith(`/api/admin/ready-stays/${row().id}/approve`,expect.objectContaining({method:"POST",body:"{}"}));
  await waitFor(()=>expect(mocks.refresh).toHaveBeenCalledOnce());
 });
 it("exposes pending/error states and unlocks manual retry after a transport failure",async()=>{
  let reject: (error:Error)=>void=()=>{};
  mocks.fetch.mockImplementationOnce(()=>new Promise((_resolve,r)=>{reject=r;}));
  mount();fireEvent.click(screen.getByRole("button",{name:"Accept"}));
  expect(screen.getByRole("article")).toHaveAttribute("aria-busy","true");
  expect(screen.getByRole("button",{name:"Decline"})).toBeDisabled();
  expect(screen.getByRole("status")).toHaveTextContent("Saving changes");
  await act(async()=>reject(new Error("synthetic offline")));
  expect(await within(screen.getByRole("article")).findByRole("alert")).toHaveTextContent("Please try again");
  expect(screen.getByRole("button",{name:"Accept"})).toBeEnabled();
  expect(mocks.fetch).toHaveBeenCalledOnce();
 });
 it("keeps the denial reason safeguard, including cancel and blank responses",async()=>{
  const prompt=vi.spyOn(window,"prompt").mockReturnValueOnce(null).mockReturnValueOnce(" ").mockReturnValueOnce("  Proof unclear  ");mount();
  for(let i=0;i<2;i++){fireEvent.click(screen.getByRole("button",{name:"Decline"}));expect(mocks.fetch).not.toHaveBeenCalled();}
  fireEvent.click(screen.getByRole("button",{name:"Decline"}));
  expect(prompt).toHaveBeenCalledWith("Reason for denial");
  expect(mocks.fetch).toHaveBeenCalledWith(`/api/admin/ready-stays/${row().id}/reject`,expect.objectContaining({body:JSON.stringify({reason:"Proof unclear"})}));
  await screen.findByText(/Owner notified/);
 });
 it("preserves live listing controls, removal confirmation, and create form fields",async()=>{
  const confirm=vi.spyOn(window,"confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);mount({status:"active",verification_status:"approved"});
  expect(screen.getByRole("spinbutton",{name:"Adjust owner base payout per point"})).toHaveValue(23);
  fireEvent.click(screen.getByRole("button",{name:"Remove Listing"}));expect(mocks.fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:"Remove Listing"}));expect(confirm).toHaveBeenCalledTimes(2);
  expect(mocks.fetch).toHaveBeenCalledWith("/api/admin/ready-stays",expect.objectContaining({method:"DELETE",body:JSON.stringify({id:row().id})}));
  await screen.findByText("Listing removed.");
  fireEvent.click(screen.getByRole("button",{name:"Create Ready Stay"}));
  expect(screen.getByPlaceholderText("owner_id")).toBeInTheDocument();expect(screen.getByLabelText("Featured")).toBeInTheDocument();
 });
 it("shows an expired admin status without live pricing or approval actions",()=>{
  mount({status:"active",verification_status:"approved",check_out:"2020-01-20",is_test_listing:true});
  expect(screen.getByText("test listing · expired — not booked")).toBeInTheDocument();
  expect(screen.getByText("This listing expired and cannot be approved or republished.")).toBeInTheDocument();
  expect(screen.queryByRole("spinbutton",{name:"Adjust owner base payout per point"})).not.toBeInTheDocument();
  expect(screen.queryByText("Listing accepted.")).not.toBeInTheDocument();
 });
 it("flags an expired listing whose source rental is booked for review",()=>{
  mount({status:"active",verification_status:"approved",check_out:"2020-01-20",source_rental_status:"booked"});
  expect(screen.getByText("Expired listing — booking status needs review")).toBeInTheDocument();
  expect(screen.getByText("This listing expired, but its linked rental is marked booked. Review the rental booking and payout records.")).toBeInTheDocument();
  expect(screen.queryByRole("spinbutton",{name:"Adjust owner base payout per point"})).not.toBeInTheDocument();
 });
 it("marks only the selected deep-link reservation read",async()=>{
  readState.rows=[{id:"selected-alert",ready_stay_id:row().id,read_at:null},{id:"unrelated-alert",ready_stay_id:"33333333-3333-4333-8333-333333333333",read_at:null}];
  mocks.fetch.mockImplementation((url,options)=>readAlert(new Request(`http://localhost${url}`,options)));
  render(<><AlertRead requestId={row().id} source="ready_stay"/><Manager rows={[row(),row({id:"33333333-3333-4333-8333-333333333333"})]} resorts={[]}/></>);
  await waitFor(()=>expect(mocks.fetch).toHaveBeenCalledOnce());
  expect(mocks.fetch).toHaveBeenCalledWith("/api/admin/reservations/alerts/read",expect.objectContaining({body:JSON.stringify({requestId:row().id,source:"ready_stay"})}));
  await waitFor(()=>expect(readState.rows[0].read_at).toEqual(expect.any(String)));
  expect(readState.rows[1].read_at).toBeNull();
 });
});
