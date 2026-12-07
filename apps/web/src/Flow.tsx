const steps = [
  { n: 1, who: "Insurer's policy system", what: "Sees a lapse, ownership transfer or add-on. Calls our API: POST /api/insurer/inspections.", page: "/insurer", label: "Open insurer page", real: "Your policy admin system" },
  { n: 2, who: "Our service", what: "Checks scope (not a clean renewal, not commercial, value not above ₹25 lakh), creates the inspection, puts own-damage cover on hold, sends the customer a 72-hour link.", page: "/insurer", label: "See it created", real: "SMS / WhatsApp provider" },
  { n: 3, who: "Customer's phone", what: "Receives the SMS and taps the link. Opening it is tracked.", page: "/inbox", label: "Open the phone inbox", real: "The customer's real phone" },
  { n: 4, who: "Customer web app", what: "Notice and consent, then 12 guided angles in one silent recording. Camera needs a real phone; here you can simulate it.", page: "/inbox", label: "Open link from the inbox", real: "Safari or Chrome on the phone" },
  { n: 5, who: "Upload", what: "Resumable chunked upload to private storage. A dropped connection resumes; it never counts as a failed attempt.", page: "/docs", label: "See the upload API", real: "Cloud storage bucket" },
  { n: 6, who: "Analysis (automatic)", what: "Decodes the video, checks what was really filmed, reads plate and chassis locally, runs the four fraud checks and the dent detectors, then applies the SOP rules.", page: "/review", label: "Staff console", real: "Worker / queue" },
  { n: 7, who: "Customer sees", what: "One consolidated re-shoot request, or a neutral surveyor message, or 'being reviewed'. Never an internal reason.", page: "/inbox", label: "Messages", real: "SMS + status page" },
  { n: 8, who: "Staff", what: "Reviewer opens the video at the finding timestamp and decides. Fraud desk handles referrals. Severe damage needs a reviewer to confirm.", page: "/review", label: "Staff console (token)", real: "Your reviewers' login" },
  { n: 9, who: "Our service → insurer", what: "Signed webhook with a neutral status. The insurer's system verifies the signature, ignores duplicates and activates own-damage cover.", page: "/insurer", label: "See webhooks and cover", real: "Your webhook endpoint" },
  { n: 10, who: "Customer", what: "Sees 'cover active' only after the insurer has confirmed it.", page: "/inbox", label: "Messages", real: "Status page" },
];
export default function Flow() {
  return (
    <main className="screen wide">
      <h1>The whole flow</h1>
      <p className="small">This is how an inspection moves between your insurer system, our middleware, the customer and our reviewers. Every box links to a working page. Camera capture is simulated until real phones are tested.</p>
      <ol className="flow">
        {steps.map((s) => (
          <li key={s.n}>
            <div className="num">{s.n}</div>
            <div><strong>{s.who}</strong><div>{s.what}</div>
              <div className="small">In production: {s.real}</div>
              <a href={s.page} target="_blank" rel="noreferrer">{s.label} →</a></div>
          </li>))}
      </ol>
      <h2>Try it now (about 2 minutes)</h2>
      <ol>
        <li>Open <a href="/insurer" target="_blank" rel="noreferrer">/insurer</a> and press <b>Request inspection</b>.</li>
        <li>Open <a href="/inbox" target="_blank" rel="noreferrer">/inbox</a> and press <b>Open inspection link</b>.</li>
        <li>On the customer screen press one of the <b>Simulate</b> buttons (no camera needed).</li>
        <li>Watch the timeline on <a href="/insurer" target="_blank" rel="noreferrer">/insurer</a> update, then decide in <a href="/review" target="_blank" rel="noreferrer">/review</a>.</li>
      </ol>
    </main>
  );
}
