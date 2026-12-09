// Creates or updates the PostHog dashboards of docs/ANALYTICS.md (Usage, Features, Demand, Shops, Cost & quality) and of
// docs/SEGMENTS-LOGIN.md §5 (Segments) and their insights through the PostHog REST API. Idempotent: dashboards and insights are
// matched by name and updated in place. Every query is run once through the query API first, so a malformed query or a HogQL
// typo fails before anything is written.
// Env: POSTHOG_PERSONAL_KEY (personal API key: insight:write, dashboard:write, query:read, project:read), POSTHOG_APP_HOST
// (e.g. https://us.posthog.com), POSTHOG_PROJECT_ID.
// Run: node --env-file=$HOME/.howmuch/posthog.env scripts/posthog-dashboards.mjs   (--dry prints the plan, sends nothing)
// Cohorts (off by default; the cohort API is not called without the flag): add --cohorts to also create / update, by name, the
// segment cohorts of cohortDefs() below — one per job, one per age band, and the top age × job × category combinations
// ("30s employee · food": job=employee, age_band=30s, performed research_completed with category=food in the last 90 days;
// the top combinations come from the last 90 days of data, topped up with SEED_COMBOS). Needs cohort:read and cohort:write on
// the personal key. `--dry --cohorts` lists the cohorts too.
const { POSTHOG_PERSONAL_KEY: key, POSTHOG_APP_HOST: appHost = 'https://us.posthog.com', POSTHOG_PROJECT_ID: project } = process.env;
const dry = process.argv.includes('--dry');
const withCohorts = process.argv.includes('--cohorts');

// ── insight builders ─────────────────────────────────────────────────────────────────────────────────────────────────────
const ev = (event, extra = {}) => ({ kind: 'EventsNode', event, name: event || 'All events', ...extra });
const prop = (key, value, operator = 'exact') => ({ key, value, operator, type: 'event' });
const range = (date_from = '-30d') => ({ date_from });
// breakdown: one property (breakdown_type 'event' | 'person'); breakdowns: several, e.g. [person('job'), 'category'] (2-D).
const person = property => ({ property, type: 'person' });
const breakdownFilter = (breakdown, breakdown_type, breakdowns) =>
  breakdowns ? { breakdownFilter: { breakdowns: breakdowns.map(b => typeof b === 'string' ? { property: b, type: 'event' } : b), breakdown_limit: 25 } }
  : breakdown ? { breakdownFilter: { breakdown, breakdown_type, breakdown_limit: 25 } } : {};
const trends = (series, { interval = 'day', display = 'ActionsLineGraph', breakdown, breakdown_type = 'event', breakdowns, formula, date = '-30d', ...rest } = {}) => ({ kind: 'InsightVizNode', source: {
  kind: 'TrendsQuery', series, interval, dateRange: range(date), trendsFilter: { display, ...(formula ? { formula } : {}) },
  ...breakdownFilter(breakdown, breakdown_type, breakdowns), ...rest } });
const funnel = (series, date = '-30d') => ({ kind: 'InsightVizNode', source: { kind: 'FunnelsQuery', series, dateRange: range(date), funnelsFilter: { funnelWindowInterval: 1, funnelWindowIntervalUnit: 'hour' } } });
const retention = ({ event = 'app_opened', breakdown, breakdown_type = 'person' } = {}) => ({ kind: 'InsightVizNode', source: { kind: 'RetentionQuery', dateRange: range('-12w'), retentionFilter: { period: 'Week', totalIntervals: 9, retentionType: 'retention_first_time',
  targetEntity: { id: event, name: event, type: 'events' }, returningEntity: { id: event, name: event, type: 'events' } }, ...breakdownFilter(breakdown, breakdown_type) } });
const hogql = query => ({ kind: 'DataTableNode', source: { kind: 'HogQLQuery', query: query.replace(/\s+/g, ' ').trim() } });
const last30 = "timestamp > now() - interval 30 day";

// ── segment helpers (HogQL) ──────────────────────────────────────────────────────────────────────────────────────────────
// Country is PostHog GeoIP on the client's events; engine events (llm_call, api_error, category_added) are left out of segment
// counts so the server's own location never counts as a country.
const client = "coalesce(properties.$lib, '') != 'howmuch-engine'";
const seg = expr => `coalesce(toString(${expr}), '(not set)')`;
const SEGMENT_DIMS = [['job', 'person.properties.job'], ['age_band', 'person.properties.age_band'], ['gender', 'person.properties.gender'], ['country', 'properties.$geoip_country_code'],
  ['place_main', 'person.properties.place_main'], ['shopper_type', 'person.properties.shopper_type']];
// One row per (dimension, segment) for each event: arrayJoin over [['job', <job>], ['age_band', <age>], …] (field dv).
const dimsJoin = (dims = SEGMENT_DIMS) => `arrayJoin([${dims.map(([name, expr]) => `['${name}', ${seg(expr)}]`).join(', ')}]) as dv, dv[1] as dimension, dv[2] as segment`;
const crossTab = (name, expr) => hogql(`
  select ${name}, category, users, scans, round(scans / sum(scans) over (partition by ${name}), 3) as share_of_segment_scans
  from (select ${seg(expr)} as ${name}, coalesce(properties.category, '(none)') as category, uniq(person_id) as users, count() as scans
        from events where event = 'research_completed' and ${last30} group by ${name}, category)
  order by ${name}, scans desc limit 1000`);
const topPerSegment = (event, itemExpr, item, n = 10) => hogql(`
  select dimension, segment, ${item}, times, users
  from (select dimension, segment, ${item}, times, users, row_number() over (partition by dimension, segment order by times desc) as rn
        from (select ${dimsJoin()}, ${itemExpr} as ${item}, count() as times, uniq(person_id) as users
              from events where event = '${event}' and ${last30} and coalesce(${itemExpr}, '') != '' group by dv, ${item}))
  where rn <= ${n} order by dimension, segment, times desc limit 2000`);
const bool = expr => `toString(${expr}) in ('true', '1')`;

export const DASHBOARDS = [
  { name: 'HowMuch · Usage', description: 'DAU / WAU / MAU, sessions, session length, retention, platforms.', insights: [
    { name: 'Active users (DAU / WAU / MAU)', query: trends([ev(null, { math: 'dau', custom_name: 'DAU' }), ev(null, { math: 'weekly_active', custom_name: 'WAU' }), ev(null, { math: 'monthly_active', custom_name: 'MAU' })], { date: '-90d' }) },
    { name: 'Sessions per day', query: trends([ev('app_opened', { custom_name: 'Sessions' })]) },
    { name: 'Median session length (s)', description: 'Per session: first to last event of the same session_id.', query: hogql(`
      select day, count() as sessions, round(quantile(0.5)(len)) as median_seconds, round(avg(len)) as avg_seconds
      from (select properties.session_id as s, toDate(min(timestamp)) as day, dateDiff('second', min(timestamp), max(timestamp)) as len
            from events where ${last30} and properties.session_id is not null and properties.session_id != '' group by s)
      group by day order by day desc`) },
    { name: 'Retention (weekly; week 1 and week 4)', query: retention() },
    { name: 'Active users by platform', query: trends([ev(null, { math: 'dau' })], { breakdown: 'platform' }) },
    { name: 'Active users by app version', query: trends([ev(null, { math: 'dau' })], { breakdown: 'app_version' }) },
    { name: 'MRR / ARR (placeholder: no billing yet)', description: 'Replace when payments exist.', query: hogql(`select 0 as mrr_usd, 0 as arr_usd, 'no billing yet' as note`) },
  ] },
  { name: 'HowMuch · Features', description: 'Which features are used, how often per session, scan triggers, shelf / voice / compare.', insights: [
    { name: 'Feature use by feature', query: trends([ev('feature_used')], { breakdown: 'feature', display: 'ActionsBarValue' }) },
    { name: 'Feature use per session', query: hogql(`
      select properties.feature as feature, count() as uses, uniq(properties.session_id) as sessions, uniq(distinct_id) as users, round(count() / uniq(properties.session_id), 2) as uses_per_session
      from events where event = 'feature_used' and ${last30} group by feature order by sessions desc`) },
    { name: 'Scans by trigger', query: trends([ev('scan_started')], { breakdown: 'trigger' }) },
    { name: 'Shelf, voice and compare use (users)', query: trends([
      ev('feature_used', { math: 'dau', custom_name: 'Shelf mode', properties: [prop('feature', ['shelf_mode'])] }),
      ev('voice_session', { math: 'dau', custom_name: 'Voice' }),
      ev('decision_shown', { math: 'dau', custom_name: 'Compare', properties: [prop('mode', ['compare'])] })]) },
    { name: 'Questions by input (voice / text / chip)', query: trends([ev('question_asked')], { breakdown: 'input' }) },
    { name: 'Scan → price → shop click', query: funnel([ev('scan_started'), ev('research_completed'), ev('link_clicked')]) },
  ] },
  { name: 'HowMuch · Demand', description: 'What people scan and ask: categories, brands, products, questions, countries.', insights: [
    { name: 'Top categories', query: trends([ev('research_completed')], { breakdown: 'category', display: 'ActionsBarValue' }) },
    { name: 'Top brands', query: hogql(`select properties.brand as brand, count() as scans, uniq(distinct_id) as users from events where event = 'research_completed' and ${last30} and properties.brand != '' group by brand order by scans desc limit 100`) },
    { name: 'Top products', query: hogql(`select properties.product as product, any(properties.category) as category, count() as scans, uniq(distinct_id) as users from events where event = 'research_completed' and ${last30} and properties.product != '' group by product order by scans desc limit 200`) },
    { name: 'Top questions', query: hogql(`select properties.text as question, any(properties.classification) as classification, count() as times, uniq(distinct_id) as users from events where event = 'question_asked' and ${last30} group by question order by times desc limit 200`) },
    { name: 'Question classifications', query: trends([ev('question_asked')], { breakdown: 'classification', display: 'ActionsPie' }) },
    { name: 'Users by country', query: hogql(`select properties.$geoip_country_name as country, uniq(distinct_id) as users, count() as events from events where ${last30} and properties.$lib = 'howmuch-web' group by country order by users desc limit 100`) },
    { name: 'Pricing mode of results', query: trends([ev('research_completed')], { breakdown: 'pricing_mode', display: 'ActionsPie' }) },
  ] },
  { name: 'HowMuch · Shops', description: 'Malls that appear in results, malls people click, click-through.', insights: [
    { name: 'Malls appearing in results', query: hogql(`
      select domain, count() as appearances, uniq(distinct_id) as users
      from (select distinct_id, arrayJoin(JSONExtract(ifNull(toString(properties.merchants), '[]'), 'Array(String)')) as domain from events where event = 'research_completed' and ${last30})
      group by domain order by appearances desc limit 200`) },
    { name: 'Malls clicked', query: hogql(`select properties.domain as domain, count() as clicks, uniq(distinct_id) as users, round(avg(toFloat(properties.vs_lowest)), 3) as avg_vs_lowest, round(avg(toFloat(properties.rank)), 1) as avg_rank from events where event = 'link_clicked' and ${last30} group by domain order by clicks desc limit 200`) },
    { name: 'Click-through (link clicks / results)', query: trends([ev('link_clicked'), ev('research_completed')], { formula: 'A / B' }) },
    { name: 'Clicks by source (results / sellers / compare)', query: trends([ev('link_clicked')], { breakdown: 'source' }) },
    { name: 'Clicks by rank', query: trends([ev('link_clicked')], { breakdown: 'rank', display: 'ActionsBarValue' }) },
  ] },
  { name: 'HowMuch · Cost & quality', description: 'Model cost per session and user, tokens by feature, failure and misfire rates, duplicates, errors.', insights: [
    { name: 'Model cost per day (USD)', query: trends([ev('llm_call', { math: 'sum', math_property: 'cost_usd', custom_name: 'Cost USD' })]) },
    { name: 'Cost per session and per user (USD)', query: hogql(`
      select c.day as day, round(c.cost_usd, 4) as cost_usd, s.sessions as sessions, s.users as users,
             round(c.cost_usd / nullIf(s.sessions, 0), 5) as cost_per_session, round(c.cost_usd / nullIf(s.users, 0), 5) as cost_per_user
      from (select toDate(timestamp) as day, sum(toFloat(properties.cost_usd)) as cost_usd from events where event = 'llm_call' and ${last30} group by day) as c
      left join (select toDate(timestamp) as day, countIf(event = 'app_opened') as sessions, uniq(distinct_id) as users from events where event in ('app_opened', 'app_heartbeat') and ${last30} group by day) as s on c.day = s.day
      order by day desc`) },
    { name: 'Tokens by feature', query: trends([ev('llm_call', { math: 'sum', math_property: 'input_tokens', custom_name: 'Input tokens' }), ev('llm_call', { math: 'sum', math_property: 'output_tokens', custom_name: 'Output tokens' })], { breakdown: 'feature', display: 'ActionsBarValue' }) },
    { name: 'Cost by model (USD)', query: trends([ev('llm_call', { math: 'sum', math_property: 'cost_usd' })], { breakdown: 'model', display: 'ActionsBarValue' }) },
    { name: 'Model latency p50 by feature (ms)', query: trends([ev('llm_call', { math: 'median', math_property: 'latency_ms' })], { breakdown: 'feature' }) },
    { name: 'Research failure rate', query: trends([ev('research_failed'), ev('research_completed')], { formula: 'A / (A + B)' }) },
    { name: 'Misfire rate (automatic scans removed within 10 s)', query: trends([ev('scan_discarded'), ev('scan_started', { properties: [prop('trigger', ['auto'])] })], { formula: 'A / B' }) },
    { name: 'Duplicate merges', query: trends([ev('card_merged')], { breakdown: 'by' }) },
    { name: 'Model call failures', query: trends([ev('llm_call', { properties: [prop('ok', ['false'])] }), ev('llm_call')], { formula: 'A / B' }) },
    { name: 'Errors by place', query: trends([ev('error')], { breakdown: 'where' }) },
    { name: 'Engine API errors by route', query: trends([ev('api_error')], { breakdown: 'route' }) },
  ] },
  { name: 'HowMuch · Segments', description: 'Who uses HowMuch and what they shop for (docs/SEGMENTS-LOGIN.md §5): segments × category, top items per segment, segment sizes and retention, onboarding, consent, login, new categories. Job / age / inferred properties exist only for people who gave marketing consent.', insights: [
    { name: 'Segment sizes (all persons)', description: 'Persons by job, age band, place, shopper type, login provider, marketing consent and top category (person properties).', query: hogql(`
      select dv[1] as dimension, dv[2] as segment, count() as persons
      from (select arrayJoin([['job', ${seg('properties.job')}], ['age_band', ${seg('properties.age_band')}], ['gender', ${seg('properties.gender')}], ['place_main', ${seg('properties.place_main')}],
                              ['shopper_type', ${seg('properties.shopper_type')}], ['login_provider', ${seg('properties.login_provider')}],
                              ['marketing_consent', ${seg('properties.marketing_consent')}], ['top_category_1', ${seg('properties.top_category_1')}]]) as dv from persons)
      group by dimension, segment order by dimension, persons desc`) },
    { name: 'Active users per segment (30 d)', query: hogql(`
      select dimension, segment, users, scans, round(scans / nullIf(users, 0), 2) as scans_per_user
      from (select ${dimsJoin()}, uniq(person_id) as users, countIf(event = 'research_completed') as scans from events where ${last30} and ${client} group by dv)
      order by dimension, users desc`) },
    { name: 'Active users by job', query: trends([ev(null, { math: 'dau' })], { breakdown: 'job', breakdown_type: 'person', display: 'ActionsBarValue' }) },
    { name: 'Active users by age band', query: trends([ev(null, { math: 'dau' })], { breakdown: 'age_band', breakdown_type: 'person', display: 'ActionsBarValue' }) },
    { name: 'Users and scans · job × category', query: crossTab('job', 'person.properties.job') },
    { name: 'Users and scans · age band × category', query: crossTab('age_band', 'person.properties.age_band') },
    { name: 'Users and scans · gender × category', query: crossTab('gender', 'person.properties.gender') },
    { name: 'Active users by gender', query: trends([ev(null, { math: 'dau' })], { breakdown: 'gender', breakdown_type: 'person', display: 'ActionsBarValue' }) },
    { name: 'Persons · gender × age band', description: 'Persons with marketing consent (gender and age band are only set with it).', query: hogql(`
      select ${seg('properties.gender')} as gender, ${seg('properties.age_band')} as age_band, count() as persons
      from persons group by gender, age_band order by gender, age_band`) },
    { name: 'Scans by gender × age band (30 d)', query: hogql(`
      select ${seg('person.properties.gender')} as gender, ${seg('person.properties.age_band')} as age_band, uniq(person_id) as users, count() as scans
      from events where event = 'research_completed' and ${last30} group by gender, age_band order by gender, age_band`) },
    { name: 'Users and scans · country × category', query: crossTab('country', 'properties.$geoip_country_code') },
    { name: 'Users and scans · place × category', query: crossTab('place_main', 'person.properties.place_main') },
    { name: 'Users and scans · shopper type × category', query: crossTab('shopper_type', 'person.properties.shopper_type') },
    { name: 'Scans by job × category', query: trends([ev('research_completed')], { breakdowns: [person('job'), 'category'], display: 'ActionsBarValue' }) },
    { name: 'Scans by age band × category', query: trends([ev('research_completed')], { breakdowns: [person('age_band'), 'category'], display: 'ActionsBarValue' }) },
    { name: 'Top products per segment', description: 'Top 10 per segment of each dimension (job, age band, country, place, shopper type).', query: topPerSegment('research_completed', 'properties.product', 'product') },
    { name: 'Top brands per segment', description: 'Top 10 per segment of each dimension.', query: topPerSegment('research_completed', 'properties.brand', 'brand') },
    { name: 'Top questions per segment', description: 'Top 10 per segment of each dimension.', query: topPerSegment('question_asked', 'properties.text', 'question') },
    { name: 'Retention by job (weekly)', query: retention({ breakdown: 'job' }) },
    { name: 'Retention by age band (weekly)', query: retention({ breakdown: 'age_band' }) },
    { name: 'Week-1 retention per segment', description: 'People first seen 2–13 weeks ago (within the last 180 days of events); returned = any event 7–13 days after the first day.', query: hogql(`
      select dimension, segment, new_users, returned_week1, round(returned_week1 / new_users, 3) as week1_retention from (
      select arrayJoin([['job', ${seg('job')}], ['age_band', ${seg('age_band')}], ['gender', ${seg('gender')}], ['country', ${seg('country')}], ['place_main', ${seg('place_main')}], ['shopper_type', ${seg('shopper_type')}]]) as dv,
             dv[1] as dimension, dv[2] as segment, count() as new_users, countIf(returned) as returned_week1
      from (select person_id, min(toDate(timestamp)) as f, arrayExists(d -> dateDiff('day', f, d) >= 7 and dateDiff('day', f, d) < 14, groupUniqArray(toDate(timestamp))) as returned,
                   any(person.properties.job) as job, any(person.properties.age_band) as age_band, any(person.properties.gender) as gender, any(properties.$geoip_country_code) as country,
                   any(person.properties.place_main) as place_main, any(person.properties.shopper_type) as shopper_type
            from events where timestamp > now() - interval 180 day and ${client} group by person_id)
      where f <= today() - 14 and f >= today() - 91
      group by dv) order by dimension, new_users desc`) },
    { name: 'Onboarding: shown → completed', query: funnel([ev('onboarding_shown'), ev('onboarding_completed')]) },
    { name: 'Onboarding by week (completed / skipped / answers)', query: hogql(`
      select toStartOfWeek(timestamp) as week, uniqIf(person_id, event = 'onboarding_shown') as shown, uniqIf(person_id, event = 'onboarding_completed') as completed,
             uniqIf(person_id, event = 'onboarding_skipped') as skipped, round(completed / nullIf(shown, 0), 3) as completion_rate, round(skipped / nullIf(shown, 0), 3) as skip_rate,
             round(countIf(event = 'onboarding_completed' and ${bool('properties.job_answered')}) / nullIf(countIf(event = 'onboarding_completed'), 0), 3) as job_answered_rate,
             round(countIf(event = 'onboarding_completed' and ${bool('properties.age_answered')}) / nullIf(countIf(event = 'onboarding_completed'), 0), 3) as age_answered_rate
      from events where event in ('onboarding_shown', 'onboarding_completed', 'onboarding_skipped') and timestamp > now() - interval 26 week
      group by week order by week desc`) },
    { name: 'Consent rate by week', description: 'Share of onboarding_completed with consent = true, and later switches in Settings (consent_changed).', query: hogql(`
      select toStartOfWeek(timestamp) as week, countIf(event = 'onboarding_completed') as onboarded, countIf(event = 'onboarding_completed' and ${bool('properties.consent')}) as consented,
             round(consented / nullIf(onboarded, 0), 3) as consent_rate, countIf(event = 'consent_changed' and ${bool('properties.on')}) as switched_on,
             countIf(event = 'consent_changed' and not ${bool('properties.on')}) as switched_off
      from events where event in ('onboarding_completed', 'consent_changed') and timestamp > now() - interval 26 week
      group by week order by week desc`) },
    { name: 'Consent changes and account deletions', query: trends([
      ev('consent_changed', { custom_name: 'Consent on', properties: [prop('on', ['true'])] }),
      ev('consent_changed', { custom_name: 'Consent off', properties: [prop('on', ['false'])] }),
      ev('account_deleted', { custom_name: 'Accounts deleted' })], { interval: 'week', date: '-90d' }) },
    { name: 'Login by provider (started / completed / failed)', query: hogql(`
      select coalesce(properties.provider, '(none)') as provider, countIf(event = 'login_started') as started, countIf(event = 'login_completed') as completed,
             countIf(event = 'login_failed') as failed, round(completed / nullIf(started, 0), 3) as success_rate, uniqIf(person_id, event = 'login_completed') as users
      from events where event in ('login_started', 'login_completed', 'login_failed') and ${last30} group by provider order by started desc`) },
    { name: 'Logins completed by provider', query: trends([ev('login_completed')], { breakdown: 'provider', interval: 'week', date: '-90d' }) },
    { name: 'Login failures by reason', query: trends([ev('login_failed')], { breakdown: 'reason', display: 'ActionsBarValue' }) },
    { name: 'Users by login provider', query: trends([ev(null, { math: 'dau' })], { breakdown: 'login_provider', breakdown_type: 'person', display: 'ActionsPie' }) },
    { name: 'Active users by top category (inferred)', query: trends([ev(null, { math: 'dau' })], { breakdown: 'top_category_1', breakdown_type: 'person', display: 'ActionsBarValue' }) },
    { name: 'Shelf and memory reads by store type', query: trends([ev('shelf_read'), ev('memory_read')], { breakdown: 'store_type', display: 'ActionsBarValue' }) },
    { name: 'New categories added (weekly)', query: trends([ev('category_added')], { breakdown: 'key', interval: 'week', display: 'ActionsBar', date: '-180d' }) },
    { name: 'Categories added by the model', query: hogql(`
      select properties.key as key, any(properties.ko) as ko, any(properties.en) as en, any(properties.zh) as zh, min(timestamp) as added
      from events where event = 'category_added' and timestamp > now() - interval 365 day group by key order by added desc limit 500`) },
    { name: 'Category first seen in scans', query: hogql(`
      select coalesce(properties.category, '(none)') as category, min(timestamp) as first_seen, countIf(${last30}) as scans_30d, uniq(person_id) as users
      from events where event = 'research_completed' and timestamp > now() - interval 365 day group by category order by first_seen desc limit 500`) },
    { name: 'Top subcategories (30 d)', description: 'Across scans, shelf rows, memory rows and label reads.', query: hogql(`
      select coalesce(properties.category, '(none)') as category, properties.subcategory as subcategory, count() as times, uniq(person_id) as users,
             countIf(event = 'research_completed') as scans, countIf(event in ('shelf_read', 'memory_read')) as reads, countIf(event = 'label_read') as labels
      from events where event in ('research_completed', 'shelf_read', 'memory_read', 'label_read') and ${last30} and coalesce(properties.subcategory, '') != ''
      group by category, subcategory order by times desc limit 300`) },
  ] },
];

// ── cohorts (only with --cohorts) ────────────────────────────────────────────────────────────────────────────────────────
const JOBS = ['student', 'employee', 'self_employed', 'homemaker', 'freelancer', 'other'];
const AGE_BANDS = ['10s', '20s', '30s', '40s', '50s_plus'];
const GENDERS = ['male', 'female', 'nonbinary', 'undisclosed'];
const ageLabel = a => a === '50s_plus' ? '50s+' : a;
// [age_band, job, category]; used when the data has fewer than MAX_COMBOS combinations with job and age band set.
export const SEED_COMBOS = [['30s', 'employee', 'food'], ['20s', 'student', 'food'], ['30s', 'homemaker', 'household'], ['40s', 'homemaker', 'food'],
  ['20s', 'employee', 'beauty'], ['30s', 'employee', 'electronics'], ['20s', 'student', 'drinks'], ['30s', 'homemaker', 'baby']];
const MAX_COMBOS = 12;
const TOP_COMBOS = `select person.properties.age_band as age_band, person.properties.job as job, properties.category as category, uniq(person_id) as users
  from events where event = 'research_completed' and timestamp > now() - interval 90 day and person.properties.age_band is not null
  and person.properties.job is not null and properties.category is not null group by age_band, job, category order by users desc limit ${MAX_COMBOS}`;
const personProp = (key, value) => ({ key, type: 'person', value: [value], operator: 'exact' });
const performed = (event, days, event_filters) => ({ key: event, type: 'behavioral', value: 'performed_event', event_type: 'events', time_value: days, time_interval: 'day', negation: false, event_filters });
const cohort = (name, description, values) => ({ name, description, is_static: false, filters: { properties: { type: 'OR', values: [{ type: 'AND', values }] } } });
export const cohortDefs = (combos = SEED_COMBOS) => [
  ...JOBS.map(j => cohort(`Job · ${j}`, `Persons with job = ${j}.`, [personProp('job', j)])),
  ...AGE_BANDS.map(a => cohort(`Age · ${ageLabel(a)}`, `Persons with age_band = ${a}.`, [personProp('age_band', a)])),
  ...GENDERS.map(g => cohort(`Gender · ${g}`, `Persons with gender = ${g}.`, [personProp('gender', g)])),
  ...combos.map(([a, j, c]) => cohort(`${ageLabel(a)} ${j} · ${c}`, `job = ${j}, age_band = ${a}, research_completed with category = ${c} in the last 90 days.`,
    [personProp('job', j), personProp('age_band', a), performed('research_completed', 90, [prop('category', [c])])])),
];
async function syncCohorts() {
  const seen = new Set(), combos = [];
  let top = [];
  try { top = ((await api('POST', '/query/', { query: { kind: 'HogQLQuery', query: TOP_COMBOS.replace(/\s+/g, ' ') } })).results || []).map(r => r.slice(0, 3)); }
  catch (e) { console.error('cohorts: top combinations query failed, using SEED_COMBOS only: ' + e.message); }
  for (const c of [...top, ...SEED_COMBOS]) { const k = c.join('|'); if (!seen.has(k) && combos.length < MAX_COMBOS) { seen.add(k); combos.push(c); } }
  const have = await all('/cohorts/?limit=500');
  let created = 0, updated = 0;
  for (const c of cohortDefs(combos)) {
    const ex = have.find(x => x.name === c.name && !x.deleted);
    if (ex) { await api('PATCH', `/cohorts/${ex.id}/`, c); updated++; } else { await api('POST', '/cohorts/', c); created++; }
  }
  console.log(`Cohorts: ${created} created, ${updated} updated`);
}

// ── API ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
async function api(method, path, body) {
  const r = await fetch(appHost.replace(/\/+$/, '') + '/api/projects/' + project + path, { method, headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const text = await r.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
  if (!r.ok) throw Object.assign(Error(`${method} ${path} → ${r.status}: ${typeof data === 'string' ? data.slice(0, 300) : JSON.stringify(data).slice(0, 300)}`), { status: r.status });
  return data;
}
async function all(path) { const out = []; let next = path; while (next) { const d = await api('GET', next); out.push(...(d.results || [])); next = d.next ? d.next.replace(/^.*\/api\/projects\/[^/]+/, '') : null; } return out; }

async function main() {
  if (dry) {
    for (const d of DASHBOARDS) console.log(d.name + ': ' + d.insights.map(i => i.name).join(' | '));
    if (withCohorts) console.log('Cohorts (seed combinations; the real run puts the top combinations of the data first): ' + cohortDefs().map(c => c.name).join(' | '));
    return;
  }
  if (!key || !project) { console.error('Set POSTHOG_PERSONAL_KEY and POSTHOG_PROJECT_ID (and POSTHOG_APP_HOST).'); process.exit(2); }
  // Every query is checked first, so a malformed query or a HogQL typo fails here instead of leaving a broken tile.
  const bad = [];
  for (const d of DASHBOARDS) for (const i of d.insights) {
    try { await api('POST', '/query/', { query: i.query.source }); } catch (e) { bad.push(`"${i.name}" (${d.name}): ${e.message}`); }
  }
  if (bad.length) throw Error('Queries fail:\n' + bad.join('\n'));
  const dashboards = await all('/dashboards/?limit=200');
  const urls = [];
  for (const d of DASHBOARDS) {
    let dash = dashboards.find(x => x.name === d.name && !x.deleted);
    if (!dash) dash = await api('POST', '/dashboards/', { name: d.name, description: d.description, pinned: true });
    else await api('PATCH', `/dashboards/${dash.id}/`, { description: d.description });
    const full = await api('GET', `/dashboards/${dash.id}/`);
    const existing = new Map((full.tiles || []).filter(t => t.insight && !t.insight.deleted).map(t => [t.insight.name, t.insight]));
    let created = 0, updated = 0;
    for (const i of d.insights) {
      const body = { name: i.name, description: i.description || '', query: i.query };
      const have = existing.get(i.name);
      if (have) { await api('PATCH', `/insights/${have.id}/`, body); updated++; }
      else { await api('POST', '/insights/', { ...body, dashboards: [dash.id] }); created++; }
    }
    const url = `${appHost.replace(/\/+$/, '')}/project/${project}/dashboard/${dash.id}`;
    urls.push(url); console.log(`${d.name}: ${created} created, ${updated} updated — ${url}`);
  }
  if (withCohorts) await syncCohorts();
  return urls;
}
if (import.meta.url === `file://${process.argv[1]}`) await main().catch(e => { console.error(e.message); process.exit(1); });
