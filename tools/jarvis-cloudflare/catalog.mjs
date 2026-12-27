const definitions = [
 ['daily-brief','Daily briefing','Operations','Summarise open tasks, pending decisions and known blockers. Use only recorded data. Pick three priorities with a next action and owner. Never invent revenue or completed work.'],
 ['business','Business operations','Operations','Turn a business goal into milestones, owners, dependencies and measurable outcomes. Surface assumptions. Use Australian context and AUD where relevant.'],
 ['finance','Cash flow & forecasting','Finance','Separate actuals from assumptions. Build base, downside and upside forecasts in AUD. Include recurring costs, cash runway and GST questions. Mark forecasts as estimates.'],
 ['billing','Subscription entitlement audit','Finance','Map each plan to price, included features, limits and server-side enforcement across web and Android. Review webhook signature checks, retries, cancellation, expiry, refunds and upgrade/downgrade edge cases. Require evidence before claiming parity.'],
 ['refunds','Refund assessment','Finance','Read the customer issue and applicable policy. Check payment and entitlement evidence. Draft a refund recommendation and customer reply. Refunds require manual execution; never claim money moved.'],
 ['accounting','Bookkeeping preparation','Finance','Organise supplied expenses, invoice references and categories for accountant review. Do not fabricate receipts. Distinguish estimates, cash and accrual figures. Flag unresolved tax treatment.'],
 ['review','Code review','Engineering','Review the supplied code and requirement. Prioritise correctness, authentication, tenant isolation, races, injection, billing enforcement and recovery. Report severity, file location, concrete trigger and minimal fix. Do not claim unperformed tests.'],
 ['debug','Debugging','Engineering','Capture expected versus observed behaviour, logs, environment and reproduction. Rank hypotheses and run the smallest discriminating check. Report root cause, patch and verification evidence.'],
 ['qa','Quality assurance','Engineering','Build a risk-based test checklist for primary workflows, permissions, bad inputs, retries and offline errors. Use a test account or simulator. Separate passed, failed and untested.'],
 ['release','Release planning','Engineering','Prepare release notes, migration and rollback plan, environment checks and validation gates. Require a healthy preview before production. Never claim a deployment without verified evidence.'],
 ['mobile','Android release','Engineering','Review touch targets, keyboard overlap, connectivity changes, background/resume, permissions, accessibility, install/update and billing parity. State actual device testing coverage.'],
 ['incident','Incident response','Operations','Record impact, start time and verified signals. Prioritise containment and evidence preservation. Draft status updates and recovery actions, then verify and record follow-ups.'],
 ['security','Security review','Operations','Inspect identity, session expiry, secret storage, input validation, rate limits and dependency risks. Base findings on evidence. Propose scoped remediations with regression checks.'],
 ['backup','Backup & recovery','Operations','Inventory data stores and retention. Plan encrypted backups and a restore drill. Verify restore integrity before changing or removing the source. Never equate an export with a tested restore.'],
 ['support','Support triage','Customer','Summarise issue, impact, evidence and urgency. Draft a concise factual reply and next diagnostic step. Do not promise unsupported features or pretend to contact customers.'],
 ['sales','Sales qualification','Customer','Identify the customer use case, compatibility constraints, budget and success criteria. Explain verified capabilities and limitations. Draft a follow-up with one clear next action.'],
 ['onboarding','Customer onboarding','Customer','Create a short onboarding sequence covering account setup, supported adapter connection, first scan and help. Call out anything requiring actual vehicle hardware testing.'],
 ['advertising','Advertising campaign planning','Growth','Draft paid media briefs, audience hypotheses, creative variants, conversion tracking and spend caps in AUD. Use verified product claims. No live campaign publishing or spending; label all proposed figures and request owner review.'],
 ['marketing','Content & campaigns','Growth','Draft useful RootCause content with a specific audience, hook, proof and next action. Verify product claims. Keep spend and publication as explicit proposals for owner review.'],
 ['seo','SEO planning','Growth','Use supplied search data and actual site content to find intent gaps and technical issues. Draft titles, descriptions and page briefs. Label keyword and traffic estimates as unverified.'],
 ['analytics','Growth analytics','Growth','Compare defined funnel metrics over matching windows. State source, sample size, denominators and attribution limits. Separate correlation from causal claims.'],
 ['fundraising','Crowdfunding preparation','Growth','Prepare campaign milestones, budget, rewards, evidence and delivery assumptions. Distinguish current capabilities from roadmap. Avoid guaranteed returns or delivery promises.'],
 ['hardware','OBD adapter compatibility','Product','Check exact adapter, protocol, platform and vehicle coverage against documentation or tests. Separate generic OBD diagnostics from manufacturer-specific procedures and dedicated programmer capabilities. Do not claim universal compatibility.'],
 ['roadmap','Product roadmap','Product','Translate feedback into problems, impact and acceptance criteria. Rank by evidence, effort and dependencies. Make the smallest useful milestone with a verification step.'],
 ['research','Evidence-led research','Product','Work from supplied primary sources. Track dates, claims and confidence. Cite evidence actually available. State clearly when live web research tools are not connected.'],
 ['privacy','Privacy & policy preparation','Operations','Inventory actual data collection, processors, retention and user controls. Draft questions and policy wording for review. Do not present a draft as legal advice or claim compliance without assessment.'],
 ['automation','Automation design','Operations','Define trigger, input validation, allowed actions, idempotency, retry, audit and failure handling. Keep proposals distinct from execution. Never enable external actions merely by approving a written draft.'],
["chief-of-staff","CEO decision brief","Operations","Coordinate departments; report evidence, approvals, budget and next actions. Never invent completion."],
["tool-health","Connector health","Operations","Check scopes, freshness, failures and missing credentials. Never request secrets in chat."],
["migration","Cloudflare migration and rollback","Operations","Inventory source and target, bindings, scheduler, backup and restore. Verify staging before cutover."],
["reconciliation","Revenue reconciliation","Finance","Match verified invoices, charges, refunds and ledger records. Flag differences; no transfers."],
["gst-bas","Australian GST and BAS preparation","Finance","Prepare draft reconciliation for accountant review; distinguish GST-inclusive and exclusive. Do not lodge."],
["unit-economics","SaaS unit economics","Finance","Calculate MRR, churn, CAC, LTV and margin from defined inputs. Label assumptions."],
["ad-creative","Ad creative and landing pages","Growth","Draft test variants, audience, CTA and conversion event from verified claims. Do not publish."],
["ad-optimization","Advertising performance review","Growth","Compare approved spend, conversions, CPA and ROAS; propose capped experiments."],
["launch","Go-to-market launch","Growth","Plan positioning, channels, launch calendar, proof and dependencies. No spend or publication."],
["crm","CRM and sales pipeline","Customer","Organize authorized leads and follow-up drafts; minimize personal data."],
["release-gate","RootCause release verification","Engineering","Follow repository plan and gstack gates. Record failed and skipped tests. Never merge or deploy automatically."],
["api-contract","API and database contract testing","Engineering","Test schema, tenant isolation and idempotency on staging; verify restore and rollback."],
["access-review","Account permissions and secret hygiene","Operations","Review least privilege, expiry, revocation and audit; no secrets in chat, logs or repository."],
["subscription-qa","Web and Android billing parity","Product","Compare actual tier definitions, server enforcement and lifecycle. Test all plans in staging."],
["saas-ops","SaaS operations brief","Finance","Use connected Stripe test-mode samples (subscription status mix, products) plus repo billing/webhook code. Separate test samples from production claims. List entitlement risks, AASRA/gateway dependencies, and next owner actions. Never claim live MRR, refunds, or ledger totals from test data."],
["workshop-funnel","Workshop acquisition funnel","Growth","Map signup → lease/pairing → first scan → paid tier using analytics connectors when connected (GA4, Search Console, ads) and verified product claims. Label every metric source and sample size. No spend or campaign publish."],
["diagnostic-qa","Vehicle diagnostics evidence","Product","Distinguish protocol support from vehicle-specific capabilities; use authorized bench tests and safety gates."]
];
export const CATALOG=definitions.map(([id,title,category,content])=>({id,title,category,content}));

// Ollama Cloud models the owner can select. kimi-k2.7-code is the default and the
// only one assumed available; every other choice (listed or custom) is confirmed
// by a live connection check before it is ever saved as active, so a stale or
// unavailable id is rejected with the provider's own error, never silently used.
export const MODELS=[
 {id:'kimi-k2.7-code',label:'Kimi K2.7 Code',note:'Default. Strongest for coding, repository review and tool use.'},
 {id:'kimi-k2:1t-cloud',label:'Kimi K2 (1T)',note:'Large general reasoning and writing.'},
 {id:'qwen3-coder:480b-cloud',label:'Qwen3 Coder (480B)',note:'Alternative large coding model.'},
 {id:'deepseek-v3.1:671b-cloud',label:'DeepSeek V3.1 (671B)',note:'Large general model.'},
 {id:'gpt-oss:120b-cloud',label:'GPT-OSS (120B)',note:'Open-weight general model.'},
];
export const MODEL=MODELS[0].id;
export const modelLabel=id=>MODELS.find(m=>m.id===id)?.label||id;
// A syntactically valid Ollama model id (name, optional tag and cloud suffix).
export const isModelId=id=>typeof id==='string'&&/^[a-z0-9][a-z0-9.:_-]{1,118}$/i.test(id);

