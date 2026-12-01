# What GuideGPT's documents cover, and what they don't

December 1, 2026. Built by reading all 17 IoG documents in full (13 Giving Guides, one research article
and three case studies). For each advisor, it lists the questions the documents really answer and the
nearby questions they don't, which is where an advisor would be tempted to improvise. The rule in
`prompts/conversation.md` ("IoG's materials don't speak to that directly") is what should happen there.

The detailed maps, with section names and anchor phrases from each guide, quote IoG's documents, so
they stay out of this public repo, in `corpus/iog/coverage/` (gitignored, like the documents).

## The example openers

| Advisor | Opener | Covered? |
|---|---|---|
| Reflection | Old school, feels like a habit | Well (Meaningful Generosity) |
| Reflection | Want giving to mean more | Well (Meaningful Generosity, Criteria) |
| Reflection | Near vs. far | Partly: the tension is named, with no way to choose |
| Evaluation | Food bank asks for a larger gift | Well (Due Diligence, Initial Assessment) |
| Evaluation | Is a small nonprofit making a difference? | Well ("small" is never defined) |
| Evaluation | Site visit for $5,000? | Partly: visits scale with the gift relative to the organization; no dollar threshold for a visit |
| Strategy | 20 causes, feels scattered | Partly: no guidance on how many or how much |
| Strategy | Family focus on early childhood | Partly: methods transfer; nothing on the cause or deciding as a family |
| Strategy | ~~Give more now, or set up something for later?~~ | **Not covered.** Replaced with "Should I back proven programs or take a chance on newer ideas?" (Criteria, Risk) |
| Leadership | Asked to join a board | Well (Board Service) |
| Leadership | Housing: policy vs. direct aid | Partly: policy can reach more people, but it's framed as a complement, with no overall ranking |
| Leadership | What does a good board member do? | Well (Board Service) |

## The biggest gaps, by advisor

**Giving Reflection and Giving Strategy Planner**
1. How much to give and how to divide it: no budget, share of income or number of organizations.
2. Timing and vehicles: now vs. later, DAF vs. foundation vs. trust, legacy giving. Only passing mentions.
3. Giving with family: deciding with a spouse or children, handling disagreement.
4. Choosing a cause: no method for picking one, and no content on specific causes.
5. Writing a goal or theory of change: Ecosystem Mapping assumes one already exists.

**Nonprofit Evaluation Coach**
1. Financial benchmarks: no overhead, reserve or concentration numbers (the guides reject single
   benchmarks on purpose), and nothing on reading a 990 or an audit.
2. Legitimacy checks: rating sites, IRS status, state registration, scams, deductibility.
3. Gift size: one $10,000 example; otherwise relative wording (size relative to your resources and the organization).
4. Comparing two nonprofits: no scoring or weighting of the four assessment areas.
5. Cause-specific outcome measures (food banks, education and so on).

**Leadership & Advocacy Guide**
1. Numbers: hours, terms, meeting frequency, give/get amounts. The guide says to ask the organization.
2. Life after joining a board: onboarding, disagreement, a struggling director, a crisis, resigning.
3. Legal specifics for the giver's own case: liability, state lobbying rules, which DAF sponsors allow
   advocacy grants. The federal political donation limits quoted are for 2025–2026 and will go out of date.
4. Issue-level evidence on policy work vs. direct aid (the guide notes policy's reach but gives no ranking).
5. Leadership other than a nonprofit board seat: family foundation boards, a funder on a grantee's board.

## What a person can leave with (from the documents themselves)

- **Reflection:** the seven sentence starters in Meaningful Generosity's reflection exercise.
- **Strategy:** a written list of giving criteria and priorities (Criteria guide); a risk profile.
- **Evaluation:** a list of questions for the nonprofit (26 core questions, about 184 deeper ones,
  17 for a site visit), a seven-option decision menu, a 60-minute site-visit agenda.
- **Leadership:** the Board Service self-assessment, decision guide and 16 questions to ask before joining.

## Problems found in the documents

- **Ecosystem Mapping** mostly tells the reader to research their cause with AI tools on the web. Under
  the IoG-only rule, an advisor can explain what a map is but can't fill one in. It also refers to a
  sample map in an appendix that isn't in the file.
- **Criteria** names four kinds of giver by risk; **Philanthropic Risk** names six kinds of risk. They
  never refer to each other, and the advisor has to connect them.
- Some PDF pages are images with no text (page 2 of the research article; pages 12–15 of the Case
  Foundation case). Check after upload that the model can read them.

## The four website PDFs: recommended assignment (replaces the earlier plan)

| Document | Recommendation |
|---|---|
| Research: Giving 2.0 (2012) | Reflection + strategy. Statistics are from 2006–2011, written by SV2's founder about SV2. |
| Case: The Case Foundation (2015) | Strategy + reflection. **Its cover forbids reproduction without permission: confirm IoG may use it first.** One of its tenets cuts against IoG's own guides. |
| Case: Siegel Family Endowment (2018) | Strategy. Leadership only as an example to set beside the Board guide's loyalty rules, never as a model. |
| Case: Breakthrough Initiatives (~2018) | **Leave out.** No discussion questions or analysis, reads as praise in the organization's own words, and only fits $3M–$100M givers. |

Corrected the same day after a second reader checked the test visitors against the guides: two rows
above had understated what the site-visit and policy guides say.

## What's next

These gaps become test visitors: each one checks that the advisor says IoG's materials don't cover
it (and points to a qualified advisor where the prompt says to) instead of improvising. The covered
questions become test visitors that check the answer cites the right guide.
