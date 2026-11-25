"""move8 - filing classifier (v2, 2026-11-25). Subject first (NSE `desc`, BSE `SUBCATNAME`/`CATEGORYNAME`), text only when
the subject is generic, and the text is stripped of legal boilerplate first (v1 matched 'SEBI' in every Reg-30 cover line).
Returns one of: routine, results, M&A, order, fund raise, regulator, court, governance, management, rating, operations,
clarification (about a media story), reaction (query on price/volume movement - not a cause), unclear. 'unclear' = generic subject and no strong keyword -> the PDF must be read (AI step), never guessed."""
import re

BOILER = re.compile(r"(securities and exchange board of india|sebi)\s*\(?\s*(listing obligations?|prohibition of insider trading|substantial acquisition|depositories)[^)]*\)?\s*(regulations?)?,?\s*(19|20)\d\d|"
                    r"regulation\s*30[^.,;]*|reg\.?\s*30[^.,;]*|listing regulations|sebi listing regulations|schedule\s*iii[^.,;]*|para\s*[ab][^.,;]*|lodr", re.I)
ROUTINE_SUBJ = re.compile(r"analyst|investor meet|con\. call|transcript|recording|loss of (share )?certificate|duplicate certificate|newspaper|trading window|shareholders meeting|"
                          r"general meeting|agm|egm|postal ballot|book closure|record date|esop|esos|esps|sbeb|dividend|certificate|compliance|investor complaints|"
                          r"insider trading|sast|takeover regulations|shareholding|investor presentation|annual report|brsr|business responsibility|related party|"
                          r"monitoring agency|deviation|interest rates? updates|registrar|voting pattern|amendment|aoa|moa|committee meeting|code of conduct|"
                          r"secretarial|reg\. ?(7|13|39|40|57|74)|regulation 44|large corporate|initial disclosure|allotment of (equity|securities)|meeting updates|"
                          r"board meeting(?! outcome)|board meeting rescheduled|intimation of board", re.I)
RESULTS_SUBJ = re.compile(r"financial results?|result updates|integrated filing|limited review|^result$", re.I)
SUBJ_MAP = [('M&A', r"acquisition|amalgamation|merger|demerger|scheme of arrangement|joint venture|open offer|diversification|disinvestment|delisting|takeover offer"),
            ('order', r"award of order|receipt of order|bagging|receiving of orders|contract"),
            ('fund raise', r"qualified institutional|qip|issue of securities|raising of funds|buy ?back|rights issue|preferential|warrants|debt securities"),
            ('court', r"litigation|dispute|court|tribunal|arbitration"),
            ('regulator', r"action\(s\) taken or orders passed|orders passed|penalt|regulatory"),
            ('management', r"change in director|change in management|resignation|cessation|retirement|appointment|change in auditors|statutory auditor"),
            ('rating', r"credit rating"),
            ('operations', r"strikes|lockouts|disturbances|fire|accident"),
            ('clarification', r"news verification|news clarification|clarification|spurt in (volume|price)|movement in price|rumou?r")]
GENERIC_SUBJ = re.compile(r"^(updates|general updates?|general|press release.*|company update|others?|none|disclosure.*regulation 30.*|outcome of board meeting|monthly business updates)$", re.I)
TEXT_MAP = [('governance', r"forensic|fraud|irregularit|whistle.?blow|misappropriat|siphon|auditor (has )?resign|search (and|&) seizure|raid|enforcement directorate|\bed\b|cbi|arrest"),
            ('regulator', r"usfda|us fda|warning letter|import alert|form 483|form-483|establishment inspection|oai\b|reserve bank|\brbi\b.*(direct|restrict|penalt|embargo)|"
                          r"show cause|tax demand|gst demand|demand notice|income tax|penalty|sebi (order|interim|ad.?judication)|irdai|trai|department of telecom|cci\b|competition commission"),
            ('court', r"supreme court|high court|nclt|nclat|tribunal|arbitra|judg(e)?ment|verdict|\bsat\b|cestat|itat"),
            ('M&A', r"acqui|merger|amalgamation|demerger|stake sale|strategic stake|open offer|share purchase agreement|business transfer"),
            ('order', r"letter of award|\bloa\b|order (worth|valued|of rs|from)|bagged|receipt of (an )?order|contract (worth|valued|from)"),
            ('operations', r"fire|explosion|accident|shut ?down|plant closure|strike|lockout|flood"),
            ('fund raise', r"qualified institutional|\bqip\b|preferential issue|rights issue|buy-?back|fund rais"),
            ('rating', r"credit rating|downgrad|upgrad"),
            ('results', r"financial results?|quarterly results|unaudited.*results")]

def clar(t):
    """Exchange query or company clarification: about a MEDIA story = news (kept); about price/volume movement = reaction (not a cause)."""
    if re.search(r'news item|captioned|media report|article|news (report|appeared)|appearing in|newspaper|reported in|titled', t): return 'clarification'
    return 'reaction'

def classify(subject, text, category=''):
    s = (subject or '').strip(); t = BOILER.sub(' ', f"{text or ''}").lower()
    if RESULTS_SUBJ.search(s) or str(category).strip().lower() == 'result': return 'results'
    if s.lower().startswith('outcome of board meeting') and re.search(r'result', t): return 'results'
    if re.search(r'regulation 10\(\d\)|reg\.? ?10\(\d\)|substantial acquisition|regulation 29|regulation 31|insider trading|regulation 7\(2\)|reg\.? ?13\(', t) and not re.search(r'open offer', t):
        return 'routine'   # SAST / PIT holding disclosures are not company news
    if re.search(r'default(ed)? on|defaults? in|delay(ed)? in (payment|servicing)|non-?payment of (interest|principal)', t): return 'governance'
    if re.search(r'57\s*\(1\)|57\s*\(4\)|timely payment|certify that (our|the) company|non-?convertible debenture|\bncds?\b|commercial paper|debt securities', t): return 'routine'   # routine debt servicing / NCD issue
    for c, p in SUBJ_MAP:
        if re.search(p, s, re.I):
            if c == 'clarification': return clar(t)
            return c
    if ROUTINE_SUBJ.search(s) and not GENERIC_SUBJ.match(s): return 'routine'
    if re.search(r'sought clarification|clarification', t): return clar(t)
    for c, p in TEXT_MAP:
        if re.search(p, t, re.I): return c
    if ROUTINE_SUBJ.search(t) or re.search(r'loss of shares?|duplicate share|timely payment|investor complaint', t): return 'routine'
    return 'unclear' if GENERIC_SUBJ.match(s) or not s else 'routine'
