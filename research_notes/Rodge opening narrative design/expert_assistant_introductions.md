# How expert-domain AI assistants introduce themselves on first contact

Research notes, 2026-10-18. Method note: most vendor help centres (support.microsoft.com, learn.microsoft.com, support.google.com, developers.google.com, help.harvey.ai, help.alpha-sense.com, intercom.com, docs.ada.cx, bloomberg.com, marketsmedia.com) were **unreachable from this sandbox by WebFetch** (DNS blocked). Only microsoft.com/haxtoolkit fetched successfully. Everything else below comes from WebSearch result text, which quotes page fragments. Where a quote is marked **(verbatim)** it was reproduced in a result snippet as page text; where marked **(paraphrase)** it is my restatement of snippet text. The team should re-verify the verbatim strings against the live pages before quoting them externally; the URLs are given for that purpose.

## KQ1. How do named expert products word their first-run / welcome message?

### Takeaway
Very little of the actual first-run copy of Bloomberg ASKB, Harvey, Hebbia, Rogo, AlphaSense, Lilli, Deckster or ChatPwC is published. What *is* published consistently follows one shape: a one-line statement of what the tool does for the user, immediately followed by **starter prompts** (three or so, task-shaped, context-dependent) rather than a capability menu. The only fully verbatim first message found is Intercom Fin's default, which does three things in two sentences: identifies itself, states readiness, and tells the user how to escape.

### Cited Findings

**Microsoft 365 Copilot in Excel**
- Microsoft's description of the product on its welcome page (verbatim, from search snippet): "Copilot in Excel is a new AI-powered chat interface that helps you get insights from and make changes to your data. Select Copilot on the ribbon to open the chat pane." The page then lists sample prompts such as "Show the growth of advertising sales from last year." — [Microsoft Support: Welcome to Copilot in Excel](https://support.microsoft.com/en-us/excel/welcome-to-copilot-in-excel) (page undated in snippet; current as of 2026).
- A hands-on review of the pane reports that the first click shows three starter prompts: "Add data insights," "Improve formatting" and "Add a formula", under a box labelled "Edit with Copilot" (paraphrase of snippet). — [A Guide to Cloud, Copilot in Excel (March 2024)](https://www.aguidetocloud.com/ai-hub/v/copilot-in-excel-march-2024)
- A university IT page lists the starter suggestions as "Suggest a formula column," "Summarize using PivotTables or charts," "Highlight cells based on a condition" (verbatim per snippet) and notes the panel's suggestions are based on current data. — [University of Iowa ITS, Microsoft 365 Copilot in Excel](https://its.uiowa.edu/microsoft-365-copilot-excel)
- Microsoft's accessibility doc confirms a "suggested prompts group" with a Refresh button (paraphrase). — [Use Copilot in Excel with a screen reader](https://support.microsoft.com/en-us/topic/use-copilot-in-excel-with-a-screen-reader-50ce6ecb-6cb0-4ef6-b965-1e56d2e2fccd)
- Microsoft's own HAX Toolkit example (fetched, verbatim): Copilot in Excel uses "latency moments as opportunities to educate users" — while loading it shows "Analyzing the data" and an example prompt "Analyze this quarter's business results and summarize three key trends." Image captured March 2023. — [HAX Toolkit: Copilot in Excel, G1 Make clear what the system can do](https://www.microsoft.com/en-us/haxtoolkit/example/copilot-in-excel-g1-make-clear-what-the-system-can-do/)
- Prerequisite framing in the welcome page (verbatim per snippet): "Your data needs to be formatted in specific ways ... and you'll need to select a cell within your table or data range before using Copilot." i.e. Microsoft states the precondition up front in the welcome text. — [Welcome to Copilot in Excel](https://support.microsoft.com/en-us/excel/welcome-to-copilot-in-excel)

**Google Gemini in Sheets**
- Help page title literally frames the welcome as a capability list: "With Gemini in Google Sheets, you can:" and describes the panel: "In the side panel, select a suggested prompt or write your own prompt." and "When you open a spreadsheet that has data, in the side panel, you'll find a summary of your spreadsheet." (verbatim per snippet). So Gemini's first move with existing data is an *unprompted summary of what it sees*, then suggestions. — [Google Docs Editors Help: Collaborate with Gemini in Google Sheets](https://support.google.com/docs/answer/14356410?hl=en)
- Third-party write-up: clicked suggestion lands in the prompt box for editing; "More suggestions" link; suggestions vary by app and by blank vs existing file (paraphrase). — [Computerworld, Generative AI in Google Sheets](https://www.computerworld.com/article/3712620/generative-ai-google-sheets-help-me-organize.html)

**Bloomberg Terminal — ASKB (the product name; there is no "Bloomberg Assistant")**
- Beta announced 23 Feb 2026 as "a powerful new conversational AI interface, now in beta" (verbatim per snippet); users "can describe multi-step activities such as pre-earnings preparation, post-earnings analysis, or meeting prep, and ASKB will assemble a structured output in minutes" (verbatim per snippet). — [Markets Media, Bloomberg introduces agentic AI to the Terminal](https://www.marketsmedia.com/bloomberg-introduces-agentic-ai-to-the-terminal/); [Bloomberg press](https://www.bloomberg.com/company/?p=45026)
- GA 15 Oct 2026: "Every answer cites the file and passage it came from, according to the company." (paraphrase of snippet). — [Unite.AI](https://www.unite.ai/?p=487690)
- Earlier Document Search & Analysis (June 2025) framed as "full transparency to the source text" and "extract cited text and data to verify assumptions" (verbatim per snippet). — [Bloomberg Professional, AI solutions](https://professional.bloomberg.com/solutions/ai); [PR Newswire via StreetInsider](https://www.streetinsider.com/PRNewswire/Investors+to+Streamline+Alpha-Generating+Research+with+Bloombergs+Latest+AI+Offering/24939133.html)
- No first-run greeting text for ASKB was found in any public source.

**Harvey (legal)**
- Quick-start guide (last updated 2 Jun 2026) tells new users to set profession, practice areas, location and language under Settings > Profile and that "you can override tone or jurisdiction in your prompt, for example by asking for UK English or analysis under New York law" (paraphrase). Workflows "ask follow-up questions to gather the context they need, so complex prompting isn't required" (paraphrase). — [Harvey Help: Sign In and Start Prompting, Quick Start Part 1](https://help.harvey.ai/articles/harvey-user-quick-start-part-1)
- Release notes 4 Feb 2026 (verbatim per snippet): "A refreshed Harvey homepage is coming soon, with a simplified prompt box, suggested prompts, and quick access to recent work." 22 May 2025: "Magic Prompt" / "Improve Prompt" button that refines a user's query. 20 Feb 2026: Assistant threads point users to an existing workflow when a task resembles it. — [Harvey Release Notes, Assistant](https://help.harvey.ai/release-notes/category/assistant)
- No Harvey welcome-message text was found.

**AlphaSense Generative Search**
- Help centre (verbatim per snippet): "Generative Search analyzes your request and creates a research plan, much like a lead analyst would." Users "can click any citation link in a response to view the original document and excerpt" and "use the related questions beneath the response to quickly explore different angles." — [AlphaSense Help: Interacting with Generative Search](https://help.alpha-sense.com/hc/en-us/articles/41666587181203-Interacting-with-Generative-Search)
- A dedicated onboarding article exists: "Jumpstart your search with quick tips and example prompts" (not fetchable here). — [AlphaSense Help](https://help.alpha-sense.com/hc/en-us/articles/42591266633875)
- Product page: "in-line citations let users verify an answer in a single click" (paraphrase). — [AlphaSense Generative Search](https://alpha-sense.com/platform/generative-search)

**Anaplan CoPlanner**
- Blog (paraphrase of snippet): CoPlanner "suggests relevant follow-up questions to keep the conversation going and help refine queries." Product page describes a suggestions panel listing follow-up actions (contribution margin, EOL products, task creation, data-source inquiry). — [Anaplan blog](https://www.anaplan.com/blog/elevate-financial-planning-with-ai-powered-insights-and-conversation/); [Anaplan CoPlanner](https://www.anaplan.com/platform/anaplan-coplanner/)

**Autodesk Assistant (engineering)**
- Autodesk help (paraphrase): described as AI-guided self-service; it "indicates the content resources used to generate the answer"; limitations stated plainly: "AI-generated responses may not always be complete or accurate." Fusion blog: Assistant lets you confirm changes before they're applied. — [Autodesk Help, Autodesk Assistant limitations and best practices](https://help.autodesk.com/cloudhelp/2027/ENU/WSPro-Help/files/GUID-9017743B-6B2E-41D1-BF66-EF3FEFEFCAB2.htm); [Autodesk Fusion blog](https://www.autodesk.com/products/fusion-360/blog/ja/a-guide-to-autodesk-assistant-in-fusion/)

**McKinsey Lilli / BCG Deckster / PwC ChatPwC**
- Lilli (secondary reporting): "users enter questions and Lilli picks out the five to seven most relevant items from a large database, returning short summaries with links, plus pointers to experts"; "two modes", internal and external knowledge (paraphrase). — [Analytics India Magazine](https://analyticsindiamag.com/?p=10098681)
- No first-message or welcome text for Lilli, Deckster or ChatPwC is public; coverage of ChatPwC is marketing-level only. — [Cyprus Mail, PwC Cyprus integrates ChatPwC](https://cyprus-mail.com/2024/04/11/pwc-cyprus-integrates-chatpwc-in-its-daily-operations)

**Intercom Fin (the one fully verbatim default introduction found)**
- Intercom's current default introduction (verbatim per snippet): "Hi there! You're speaking with Fin AI Agent. I'm well trained and ready to assist you today but you can ask for the team at any time." Intercom notes the wording "reflects the name of your AI Agent if you have changed it from 'Fin'" and that it was changed to disclose the AI "as this could be a legal requirement in some regions." — [Intercom changes: Let your customers know they're speaking with an AI agent](https://www.intercom.com/changes/en/96733-let-your-customers-know-they-re-speaking-with-an-ai-agent); [Intercom Help, welcome messages](https://www.intercom.com/help/en/articles/11892770-customizing-updating-or-troubleshooting-welcome-messages-in-intercom-messenger)
- Intercom support engineering (community, Nov–Dec 2024): Fin does not re-introduce itself inside a workflow because the user may already have met it — i.e. introduce once, not per task. — [Intercom Community](https://community.intercom.com/deploy-fin-96/workflow-finai-introduction-is-missing-8409)

### Inferences
- Across Excel, Sheets, Harvey, AlphaSense and Anaplan the dominant first-contact pattern is **one line of purpose + three context-aware starter prompts**, not a paragraph. The purpose line is written as a benefit ("helps you get insights from and make changes to your data"), the starters are written as imperatives the user can click.
- Gemini's "summary of your spreadsheet on open" and Copilot's "Analyzing the data" show that expert tools **demonstrate competence by acting on the user's own data immediately**, rather than describing capability in the abstract. For Rodge, the analogue is to open by naming what it already knows about the case (IT load, site, cooling split) and what it will fill in.
- Bloomberg, AlphaSense and Autodesk lead with **sourcing as a guarantee** ("every answer cites the file and passage", "indicates the content resources used") and state limits plainly. This is the closest published analogue to Rodge's "published / derived / estimated" promise.
- Fin's default shows the minimum viable introduction: identity, readiness, exit route. For Rodge the exit route is the voice control set ("skip", "go back", "stop").

### Gaps
- No verbatim welcome text for Bloomberg ASKB, Harvey Assistant, Hebbia Matrix, Rogo, Lilli, Deckster, ChatPwC, Causal or Mosaic Arc was found in any public source. Rogo and Hebbia searches returned only company descriptions. Causal 2.0 (March 2024) is described as LLM "wizards" that start from connected data, with no quoted copy. — [Product Hunt via hunted.space](https://hunted.space/product/causal/launches/causal-2-0)
- The Microsoft welcome page, Google help page, Harvey help centre and AlphaSense help centre could not be fetched directly from this sandbox; quotes are from search-result snippets and need live verification. Remedy: open the URLs above in a browser, or widen network access to support.microsoft.com, support.google.com, help.harvey.ai, help.alpha-sense.com.

## KQ2. What rhetorical structure do the best introductions use: outcome-led or method-led? Do they state methodology and guarantees?

### Takeaway
Published guidance and product copy both lead with the **outcome in one sentence**, then the **evidence/sourcing guarantee**, and reserve method for the moment the tool is working (Copilot's "Analyzing the data") or for the response itself (AlphaSense's "research plan", citations). Nobody found states the derivation method up front; the closest is AlphaSense's analogy "much like a lead analyst would".

### Cited Findings
- Microsoft HAX Toolkit, pattern G1-A "Introductory blurb" (fetched, verbatim): Problem: "The user needs to understand what the system can do." Solution: "Provide a brief introduction to overall system capabilities and/or to a specific feature." Design: "Make the introduction brief: One sentence or less, consumable in less than 10 seconds." "Make the introduction clear and descriptive." "Make the introduction easy to dismiss." Pitfalls: "The introduction portrays the AI system to be more capable than it is or mysterious and impossible to understand." "The introduction is catchy, but not descriptive of actual system capabilities." "Repeated exposure to the introduction may frustrate the user." — [HAX Toolkit: G1-A Introductory blurb](https://www.microsoft.com/en-us/haxtoolkit/pattern/g1-a-introductory-blurb/)
- HAX Guideline 1 "Make clear what the system can do" has five patterns: 1A introductory blurb, 1B explanation, 1C exposed system controls, 1D demonstrations of possible inputs, 1E sets of sample outputs. Guideline 2 "Make clear how well the system can do what it can do" has: 2A match precision of language to performance, 2B match precision of numbers to performance, 2C report performance information, 2D low-performance alerts. — [HAX Toolkit pattern library](https://www.microsoft.com/en-us/haxtoolkit/library/pattern/)
- AlphaSense states method as an analogy, not a procedure: "creates a research plan, much like a lead analyst would" (verbatim per snippet), and states the guarantee as a user action: click any citation to see the original document and excerpt. — [AlphaSense Help](https://help.alpha-sense.com/hc/en-us/articles/41666587181203-Interacting-with-Generative-Search)
- Bloomberg frames the guarantee as provenance: "Every answer cites the file and passage it came from" (paraphrase) and "full transparency to the source text" (verbatim per snippet). — [Unite.AI on ASKB GA](https://www.unite.ai/?p=487690); [Bloomberg Professional AI](https://professional.bloomberg.com/solutions/ai)
- Autodesk pairs the capability statement with an explicit limit in help copy: responses "may not always be complete or accurate" (paraphrase) and the assistant "indicates the content resources used to generate the answer". — [Autodesk Help](https://help.autodesk.com/cloudhelp/2027/ENU/WSPro-Help/files/GUID-9017743B-6B2E-41D1-BF66-EF3FEFEFCAB2.htm)
- Google Assistant conversation design (verbatim per snippet): "There are 3 main goals you want to accomplish with your greeting: Welcome the user, Set expectations, and Let the user take control." On expectations: draw on a familiar activity so the premise needs no explanation (the "I'm thinking of a number…" example); hold back detail because "users learn the mechanics by playing" (paraphrase). — [Google Assistant conversation design: Greetings](https://developers.google.com/assistant/conversation-design/greetings)
- Google Business Messages welcome guidance (paraphrase): the first message should make clear what the conversation can deliver and stay short; if using a persona, make clear it is a bot; conversation starters should point users to specific tasks. — [Google Business Messages: Set the stage with a welcome message](https://developers.google.com/business-communications/business-messages/guides/how-to/design/welcome-message?hl=en)

### Inferences
- HAX's "one sentence or less, under 10 seconds" plus G2's "match the precision of language and numbers to actual performance" is a direct argument for Rodge to say "labelled as estimates" rather than "accurate", and to avoid adjectives like "precise" in the opener.
- A defensible order for Rodge, assembled from these sources: (1) outcome in one sentence (HAX 1A, Google "set expectations"); (2) the provenance guarantee in one sentence (Bloomberg/AlphaSense pattern: "every figure is published, derived or labelled estimated"); (3) a hand-over question or control words (Google "let the user take control"). Method belongs in the working state and in each answer, not the greeting.

### Gaps
- No source found that explicitly states a derivation methodology ("I derive X from Y") in a welcome message. Engineering copilots (Autodesk) describe method in docs, not the greeting.

## KQ3. How do expert tools explain how to interact in one or two sentences?

### Takeaway
Three mechanisms recur: **example-based starters** (Excel, Sheets, Harvey homepage, AlphaSense "quick tips and example prompts"), **a single escape/control clause** (Fin: "you can ask for the team at any time"; Zendesk "Talk to a human" button), and **a closing question that hands control to the user** (Google). Voice-interface research supports giving automatic prompts to first-time users and user-invoked help ("what can I say?") thereafter.

### Cited Findings
- Fin default (verbatim per snippet): "...but you can ask for the team at any time." — one control clause, no menu. — [Intercom changes](https://www.intercom.com/changes/en/96733-let-your-customers-know-they-re-speaking-with-an-ai-agent)
- Google Assistant (paraphrase): "End with a narrow question that signals it is the user's turn, and make the expected answer obvious"; without a question users are unlikely to respond, producing a No Input error; the guide also advises against offering more than three options at once and against repeating the Action's name in the greeting. — [Google Assistant: Greetings](https://developers.google.com/assistant/conversation-design/greetings)
- Harvey: workflows gather context by asking follow-up questions "so complex prompting isn't required"; tone/jurisdiction can be overridden in-prompt (paraphrase). — [Harvey Quick Start](https://help.harvey.ai/articles/harvey-user-quick-start-part-1)
- Kirschthaler, Porcheron, Fischer, "What Can I Say? Effects of Discoverability in VUIs on Task Performance and User Experience" (CUI 2020, Wizard-of-Oz food-ordering prototype): automatic prompts led to faster task completion and higher usability scores; user-initiated help ("what can I say?") was preferred for long-term use as less intrusive. (Summary comes via a podcast digest in the search result; verify against the paper.) — [Nottingham Research Repository](https://nottingham-repository.worktribe.com/output/4632840/what-can-i-say-effects-of-discoverability-in-vuis-on-task-performance-and-user-experience); [Horizon CDT summary](https://cdt.horizon.ac.uk/2020/06/24/supporting-discoverability-in-voice-interfaces)
- Furqan, Myers, Zhu, "Learnability through Adaptive Discovery Tools in Voice User Interfaces" (CHI EA 2017, DiscoverCal): adapts discovery prompts to context and user performance so learnability continues beyond first use. — [Drexel repository](https://researchdiscovery.drexel.edu/esploro/outputs/conferenceProceeding/Learnability-through-Adaptive-Discovery-Tools-in/991019173777804721)
- AI UX pattern page on "prompt starters" (paraphrase): starters are example prompts or suggested actions shown before the user has typed anything; at least one should include sample context so the first tap completes a real job; anti-patterns are starters for capabilities the product cannot deliver well, vague "Ask me anything", and no way to dismiss them once the user is experienced. — [AI UX Playground: Prompt starters](https://aiuxplayground.com/pattern/prompt-starters)
- Ada (bot platform) greeting guidance (paraphrase): a good greeting is clear about who the user is talking to, "stays focused by outlining exactly what the Agent can do", matches brand tone, stays concise, uses "simple sentences that sound like real speech"; many enterprises add an AI disclosure. — [Ada Docs: Greetings best practices](https://docs.ada.cx/docs/automation/greetings/best-practices)
- Pylon (paraphrase): keep greetings context-dependent rather than static. — [Pylon KB: AI Agent Greeting Rules](https://kb.help.usepylon.com/articles/5639580491-ai-agent-greeting-rules)
- Zendesk (paraphrase): greeting set under "Start of the conversation" with response options such as a "Talk to a human" button; warns proactive greetings "could be perceived as intrusive". — [Zendesk Support: customize Generative AI bot greeting](https://support.zendesk.com/hc/en-us/articles/9800896136602-How-can-I-customize-my-Generative-AI-bot-greeting)

### Inferences
- For a voice-steered tool like Rodge, the CUI 2020 finding argues for *saying the control words once, automatically, on first contact* ("say skip, go back or stop at any time, or ask for any figure") and thereafter only on request ("what can I say?"). This matches Fin's "introduce once, not per workflow" and HAX's "easy to dismiss / repeated exposure frustrates".
- The Google "closing narrow question" maps to Rodge ending its opener with a single question that starts the sizing ("What is the IT load?") rather than a menu.

### Gaps
- No published example of a *control-word-based* teaching sentence in a professional (non-consumer) assistant was found; the control-word evidence is from voice-UI research and from Fin's single escape clause.

## KQ4. What do product-writing guides say about the register of a professional assistant's introduction?

### Takeaway
The guides converge: short, first person is acceptable, identify the bot as a bot, say what it can do without over-claiming, and set tone to match the brand (Microsoft: "warm and relaxed, crisp and clear, and ready to lend a hand"; Mailchimp: "clarity comes before entertainment"). HAX adds the quantitative bar: one sentence, under ten seconds.

### Cited Findings
- Microsoft Writing Style Guide, chatbots and virtual agents (verbatim per snippet; page itself was not fetchable): a virtual agent "can provide information and answers, and complete tasks like booking meetings or buying tickets"; check first that a bot "will add value to the customer experience"; scripted bots "can respond only to questions that it was programmed to understand" whereas AI bots' "knowledge grows the more it interacts with people". The guide's overall voice is "warm and relaxed, crisp and clear, and ready to lend a hand" (verbatim per snippet). — [Microsoft Style Guide: Chatbots and virtual agents](https://learn.microsoft.com/en-us/style-guide/chatbots-virtual-agents); [Microsoft Style Guide welcome](https://learn.microsoft.com/en-us/style-guide/welcome/)
- Microsoft HAX G1-A (fetched, verbatim): "brief: One sentence or less, consumable in less than 10 seconds"; avoid an introduction that "portrays the AI system to be more capable than it is". — [HAX G1-A](https://www.microsoft.com/en-us/haxtoolkit/pattern/g1-a-introductory-blurb/)
- Mailchimp Content Style Guide TL;DR (verbatim per snippet): content should be "clear, useful, friendly, and appropriate"; voice "human, familiar, friendly, and straightforward"; tone "generally informal but clarity comes before entertainment"; use active voice, plain English, positive phrasing, avoid slang and jargon. The guide has **no chatbot-specific section**; it also says "Freddie [the mascot] does not talk. Don't write in his voice." — [Mailchimp Content Style Guide TL;DR](https://styleguide.mailchimp.com/tldr/); [Mailchimp Content Style Guide](https://styleguide.mailchimp.com/)
- Google Assistant: keep the welcome short ("Welcome" or "Hi"), do not open by telling the user what to do ("can come across as rude"), vary greetings for returning users, do not repeat the Action's name (paraphrase). — [Google Assistant: Greetings](https://developers.google.com/assistant/conversation-design/greetings)
- Google Business Messages: if you build a persona such as a virtual assistant, "make clear that it is a bot and not a human"; keep the first message short (paraphrase). — [Google Business Messages welcome message](https://developers.google.com/business-communications/business-messages/guides/how-to/design/welcome-message?hl=en)
- Intercom: disclosure of AI in the intro "could be a legal requirement in some regions" (verbatim per snippet). — [Intercom changes](https://www.intercom.com/changes/en/96733-let-your-customers-know-they-re-speaking-with-an-ai-agent)
- Ada: "avoid jargon and overly formal language, and instead use simple sentences that sound like real speech" (verbatim per snippet). — [Ada Docs](https://docs.ada.cx/docs/automation/greetings/best-practices)

### Inferences
- A professional register per these guides is first-person, plain, one or two short sentences, with the capability claim bounded ("I size… and label what I estimate") and an AI self-identification. Nothing in the guides favours third-person or a formal "This system…" voice.
- Mailchimp's "clarity before entertainment" and HAX's "catchy but not descriptive" pitfall both argue against a slogan-style opener for Rodge.

### Gaps
- The full text of Microsoft's chatbot style page (personality, sample dialogues) was not retrievable; only the introduction was in snippets. Zendesk has no single published persona/greeting framework; its material is setup steps. Intercom's and Zendesk's own "bot writing guides" were not located as discrete documents.

## KQ5. Is there evidence that outcome-led introductions outperform capability lists?

### Takeaway
No controlled, published A/B test comparing an outcome-led greeting with a capability list was found. The closest empirical evidence is from voice-UI discoverability (automatic prompts speed first-time task completion), chatbot onboarding (depth of onboarding affects perceived ease of use), and a field experiment on message interactivity. Vendor claims of "40% higher engagement" are unsourced.

### Cited Findings
- Kirschthaler et al. (CUI 2020): automatic prompts produced faster task completion and higher usability scores than user-initiated help in a Wizard-of-Oz study (podcast-summarised; verify). — [Nottingham repository](https://nottingham-repository.worktribe.com/output/4632840/what-can-i-say-effects-of-discoverability-in-vuis-on-task-performance-and-user-experience)
- AMCIS 2025 paper on conversational-agent onboarding: reports that "85% engage in onboarding" and that "the depth of the onboarding significantly influences ease of use", concluding onboarding is "a critical phase in CA interactions" (verbatim per snippet). — [AIS eLibrary, AMCIS 2025 SIG-HCI paper 4](https://aisel.aisnet.org/amcis2025/sig_hci/sig_hci/4)
- ECIS 2019 field experiment, 2,095 visitors: users in "high message interaction conditions were significantly more likely to self-disclose" than in low-interaction (static prompt) conditions (verbatim per snippet). — [AIS eLibrary, ECIS 2019 RP 68](https://aisel.aisnet.org/ecis2019_rp/68)
- A NetApp chatbot welcome-message case study measured expectations, sentiment, success and intent and found "high comprehension but low engagement" — a greeting can be understood yet not prompt a conversation (paraphrase). — [Zurb Glare: Chatbot Welcome Messages](https://glare.zurb.com/docs/decision-map/measure/concepts/product-features/chatbot-welcome-messages)
- A vendor blog claims value-focused greetings give "40% higher engagement than generic alternatives", citing another vendor; the underlying study could not be found. Treat as unverified. — [LiveChatAI blog](https://livechatai.com/blog/ai-bot-welcome-message-examples)
- A small onboarding A/B study: "although no statistical evidence supported the hypotheses, qualitative findings highlighted some positive effects of onboarding" (verbatim per snippet). — [IADT archive](https://archive.onshow.iadt.ie/?p=27363)
- Ant Design research: new users expect empty states to have explanatory notes and recommended actions (paraphrase). — [Ant Design: Empty state research](https://ant.design/docs/spec/research-empty/)
- 2024 arXiv paper on enterprise AI assistants proposes proactive, context-aware questions to improve feature discoverability, evaluated on Adobe AI Assistant data (paraphrase). — [arXiv 2412.10933](https://arxiv.org/abs/2412.10933v1)
- An opinion essay argues AI products "collapsed the empty state into a prompt box" causing first-session drop-off; author discloses commercial interest; no independent data. — [UX Collective](https://uxdesign.cc/the-death-of-the-empty-state-in-ai-products-2026-e11439fbb688)

### Inferences
- The defensible claim is narrower than "outcome-led beats capability list": evidence supports (a) giving first-time users automatic, concrete prompts; (b) interactive/question-ending openers over static statements; (c) keeping the introduction short and dismissable. An outcome-led one-liner followed by a concrete first question is consistent with all three; a capability list satisfies none of them.

### Gaps
- No A/B result, usability study or case study was found that isolates outcome-led vs capability-list wording in a professional assistant. If the team needs a number, it would have to run its own split test; the Zurb case study gives a four-metric frame (expectations, sentiment, success, intent) for doing so.

## Appendix: candidate structure for Rodge, assembled from the sourced patterns (inference, not a finding)

Sentence 1, outcome (HAX 1A, Google "set expectations"): what Rodge produces from what input — sizing from IT load and cooling split through plant, capex/opex, debt cover, returns and terminal value.
Sentence 2, guarantee (Bloomberg/AlphaSense/Autodesk sourcing pattern; HAX G2 precision-matching): every figure is published, derived, or labelled as an estimate; nothing is invented.
Sentence 3, steering (Fin escape clause; CUI 2020 automatic first prompt): say skip, go back or stop at any time, or ask for any figure or term.
Sentence 4, hand-over (Google "narrow question"): the first input question.
Per the sources: four short sentences, first person, spoken-length, shown once and then available on request.
