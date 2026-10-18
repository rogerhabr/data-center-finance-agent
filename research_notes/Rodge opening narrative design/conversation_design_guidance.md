# Published conversation-design guidance on the opening (welcome / first-turn) statement

Researched 2026-10-18. **Access note (read first):** the sandbox's egress policy blocked
direct fetches of `developers.google.com`, `developer.amazon.com`, `learn.microsoft.com`,
`nngroup.com`, `dl.acm.org`, `arxiv.org` and `medium.com` (DNS resolution refused). Only
`developer.apple.com` was fetched in full. Everything else below comes from server-side
`WebSearch` result text, which quotes fragments of the primary pages. Where a sentence is
in quotation marks it was returned as page text by the search index; where it is
paraphrased it is marked *(paraphrase from search snippet)*. Pages worth opening by hand to
confirm exact wording are listed under Gaps. Remedy: widen network access to the hosts
named above (environment settings > Network access) and re-fetch.

---

## KQ1. What the major style guides say the first turn should do, and avoid

### Takeaway
All four vendor guides converge on a three-part opening: (1) a short greeting that confirms
the user is in the right place, (2) a one-line statement of what the assistant does that
*sets expectations* rather than enumerates features, and (3) an immediate hand-back of
control via a narrow question or a small set of suggested things to say. Microsoft is the
one guide that explicitly prefers a menu over an open question for chat bots, but its menu
is a handful of top tasks, not a catalogue; Apple and Google explicitly tell you to cut
anything the user will hear repeatedly.

### Cited Findings

**Google — Conversation Design guidelines, "Greetings"**
- A greeting has three goals: "welcome the user, set expectations, and let the user take control." — [Google, Greetings](https://developers.google.com/assistant/conversation-design/greetings)
- Welcome step: "Greet the user briefly, e.g., with a simple 'Welcome' or 'Hi'." Jumping straight into instructions with no greeting is flagged as a mistake because users may find the persona rude. — [Google, Greetings](https://developers.google.com/assistant/conversation-design/greetings)
- Do not repeat the Action's name: either the user or the Assistant has already said "Number Genie" as part of the invocation. — [Google, Greetings](https://developers.google.com/assistant/conversation-design/greetings)
- Set expectations by "building on users' existing mental model": the Number Genie opener "I'm thinking of a number…" is cited as needing no further explanation because it taps the known format of a guessing game; saying "first guess" "sets the user's expectations that this will be a back-and-forth conversation." — [Google, Greetings](https://developers.google.com/assistant/conversation-design/greetings)
- Let the user take control by asking a narrow question (in the example, users answer with "a number from 1 to 100"). — [Google, Greetings](https://developers.google.com/assistant/conversation-design/greetings)
- Tapering: "consider both first-time and repeat users"; novices "may need more detailed descriptions of options" while "that same detail can become frustrating to more experienced users", who may instead benefit from "a tip about an advanced feature". — [Google, Greetings](https://developers.google.com/assistant/conversation-design/greetings)
- Vary the greeting according to the invocation that opened the Action (deep-link vs plain invocation). *(paraphrase from search snippet)* — [Google, Greetings](https://developers.google.com/assistant/conversation-design/greetings)
- Verbatim example opening was **not** retrievable (only the fragments above); the sample's strings live in the official repo [actions-on-google/dialogflow-number-genie-nodejs](https://github.com/actions-on-google/dialogflow-number-genie-nodejs) (github.com returned HTTP 400 from the sandbox).
- Google Business Messages (separate product, same company): a welcome message "should clearly set expectations about what the conversation can deliver", "explain the agent's functionality at a high level", and "include conversation starters to guide users down specific paths." — [Google, Set the stage with a welcome message](https://developers.google.com/business-communications/business-messages/guides/how-to/design/welcome-message)
- Google "Learn about conversation": repeat users "often know which questions are coming" and may volunteer extra information; a design that asks them again "frustrates them." *(paraphrase from search snippet)* — [Google, Learn about conversation](https://developers.google.com/assistant/conversation-design/learn-about-conversation)
- Google Dialogflow implementation tips: remember user preferences and "customize greetings for returning users." *(paraphrase)* — [Google, Dialogflow tips](https://developers.google.com/assistant/df-asdk/dialogflow/tips)

**Amazon — Alexa design guidance**
- Welcome-prompt template, verbatim: `"Welcome to the skill {skill_name}, this skill will provide you {skill's_functionality}. Please say {prompt} to do {functionality}."` — [Amazon, Design the Prompts for Your Skill](https://developer.amazon.com/en-US/docs/alexa/interaction-model-design/design-the-prompts-for-your-skill.html)
- "One of the most important prompts is the welcome prompt. The welcome prompt gives you the opportunity to introduce the user to the skill and its basic functions." — same page.
- Negative example: a bare "What would you like to do?" is the doc's bad example "because it never identifies the skill"; stated minimum is that a welcome prompt "must identify the skill and leave the session open with a prompt." *(paraphrase)* — same page.
- "Any specific phrases need to be exactly supported by the interaction model of the skill." — same page. (Transfers directly to an LLM assistant: never suggest a phrasing the assistant cannot actually act on.)
- Blog, Do/Don't pair: the "Don't" launch is a bare "What would you like to do?"; the "Do" confirms the skill name and tells new users "you can ask for 'help' any time for assistance." "A welcome prompt (something as simple as 'Welcome back to MySkill') reinforces to the customer that they are in a skill experience." New customers should be told which actions they can take; every launch gets a short welcome (back) prompt. — [Amazon blog, Best Practices for the Welcome Experience and Prompting](https://developer.amazon.com/en-US/blogs/alexa/post/cdbde294-8e41-4147-926f-56cdc2a69631/best-practices-for-the-welcome-experience-and-prompting-in-alexa-skill)
- Certification guidance: the welcome prompt "should include the skill name, give specific examples of what to do, and ask the user what they want to do next"; exception when the core function completes inside the welcome (fact skills). *(paraphrase)* — [Amazon blog, First steps to a successful skill certification](https://developer.amazon.com/en-GB/blogs/alexa/alexa-skills-kit/2020/07/first-steps-to-a-successful-skill-certification)
- Live-skills tips: "a welcome prompt must briefly describe the skill's functionality, including a quick guide on how to navigate further in the skill." — [Amazon blog, Tips to Maintain Positive Customer Experience in Live Skills](https://developer.amazon.com/en-US/blogs/alexa/alexa-skills-kit/2020/12/tips-to-maintain-positive-customer-experience-in-live-skills)
- Ordering of a welcome (Bitcoin Exchange example): "The first part orients the user by welcoming them to your skill. The next part tells the user what the skill does. And lastly, the message lists utterances that the user can say to perform the intents." — [Amazon blog, Guiding Users with Successful Alexa Prompts for Custom Slots](https://developer.amazon.com/en-US/blogs/alexa/post/6c732243-8ea6-4a1f-828e-29717188af22/guiding-users-with-successful-alexa-prompts-for-custom-slot)
- Expectation mismatch: "It's surprising how quickly you can dampen the user's engagement with your skill if the user's expectations don't line up with what your skill can do." Expectations are set by name, description, sample utterances and the welcome message. — [Amazon blog, Set Clear Expectations on What Your Alexa Skill Can Do](https://developer.amazon.com/en-US/blogs/alexa/post/0cbebd41-c4b3-433a-bf99-fb045e5cd5a7/how-to-set-clear-expectations-for-what-your-alexa-skill-can-d)
- Returning users: example "Welcome back. What cuisine are you in the mood for?" — [Amazon blog, Randomize Your Responses](https://developer.amazon.com/en-US/blogs/alexa/post/37e732b7-48fa-4940-9f12-9ffde7eeeaf8/alexa-skill-recipe-randomize-your-responses-to-add-variety-to-your-skil)
- Specific beats generic: a specific prompt such as "What would you like to order?" gets users to state their request immediately, whereas "What can I help with?" does not. *(paraphrase)* — [Amazon blog, Best Practices for the Welcome Experience](https://developer.amazon.com/en-US/blogs/alexa/post/cdbde294-8e41-4147-926f-56cdc2a69631/best-practices-for-the-welcome-experience-and-prompting-in-alexa-skill)
- Situational design treats "first-time use" as its own situation with its own greeting. — [Amazon, Situational Design guide PDF](https://m.media-amazon.com/images/G/01/mobile-apps/dex/alexa/alexa-skills-kit/guide/ASK_SituationalDesign-guide._CB485840826_.pdf)

**Microsoft — Bot Service / Teams**
- "Don't start your bot with an open-ended question, such as 'How can I help you?'." Reasoning: with many capabilities the user has no way to know what to ask; a menu "conveys capabilities and reduces typing"; "You can design your bot to use menus while still supporting free form input." — [Microsoft Learn, Design a bot's first user interaction](https://learn.microsoft.com/en-us/azure/bot-service/bot-service-design-first-interaction?view=azure-bot-service-4.0)
- Older version: for a bot with one specific function, ask one pointed question instead (sandwich bot asks which bread). *(paraphrase)* — [Microsoft Docs (older), bot-design-first-interaction](https://docs.microsoft.com/en-us/bot-framework/bot-design-first-interaction)
- Teams bot design: a bot should "introduce itself and explain what it can do"; a personal welcome "includes a greeting, what the bot can do, and some suggestions for how to interact"; suggestions should be answerable without signing in. *(paraphrase)* — [Microsoft Learn, Teams bot design](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/design/bots)
- Teams personal chat: "Your bot should proactively send a welcome message to a personal chat the first time (and only the first time) a user initiates a personal chat with your bot." — [Microsoft Learn, bots-conv-personal](https://learn.microsoft.com/en-us/microsoftteams/platform/resources/bot-v3/bot-conversations/bots-conv-personal)
- Proactive welcome content: explain why the user is getting it, "What can they do with your app?", and "Invite them to try out a command, or interact with your app in some way." — [Microsoft Learn, Proactive messaging for bots](https://learn.microsoft.com/en-us/microsoftteams/platform/resources/bot-v3/bot-conversations/bots-conv-proactive)
- Composer best practice: a root menu with common choices at the start. *(paraphrase)* — [Microsoft Learn, Composer best practices](https://learn.microsoft.com/en-us/composer/concept-best-practices)
- Caveat: the Bot Framework SDK is deprecated in favour of the Microsoft 365 Agents SDK; the design page is ~2 years old. — [Microsoft Learn](https://learn.microsoft.com/en-us/azure/bot-service/bot-service-design-first-interaction?view=azure-bot-service-4.0)

**Apple — Siri HIG (fetched in full)**
- "Keep responses as succinct as possible. People might interact with Siri frequently, so they may hear the same response multiple times when answering follow-up questions or dealing with errors. Use the context of the current conversation to remove as many details as possible. Avoid including unnecessary words or attempts at humor, because both can become irritating over time." — [Apple HIG, Siri](https://developer.apple.com/design/human-interface-guidelines/siri)
- "Ask an open-ended question when the full list of options is too long. If the full list of options is too long for Siri to read in a timely way, follow up with an open-ended question to narrow the scope or get additional detail. For example, 'What kind of shoes are you interested in?'" — same.
- "Write response dialogue that's clear and descriptive … 'Which soup?' is clearer than 'Which one?'" — same.
- "Make sure the voice response can stand alone and that it doesn't depend on visual elements to fill in essential information." — same.
- "Omit your app name from responses. The system already provides verbal and visual attribution." — same.
- Apple's HIG has no "welcome message" section: Siri owns the conversational frame for system intents; the guidance is about responses. — same.

### Inferences
- Rodge's current opener (listing the categories of 17 questions) fails Google's "set expectations via a mental model" test and Apple's "remove details the user will hear repeatedly" test, while over-satisfying Microsoft's "show capabilities". The documented middle: name + one-line purpose + what happens next ("I'll ask you about the site, the power, the IT load and the money, then build the case") + an immediate first question or 2–3 example asks.
- Amazon's template is a literal 3-clause sentence (welcome, functionality, suggested phrase); Google's three goals map onto the same three clauses. A narrative opening that respects both can be a single breath plus a question.
- Microsoft's "don't ask 'How can I help you?'" and Amazon's "don't say 'What would you like to do?'" are the same anti-pattern: a hand-back with no scaffolding. The fix in both is a *specific* question or a short set of starters, not a full list.

### Gaps
- Could not fetch Google's Greetings page or the Number Genie sample to capture the full verbatim example dialogue.
- Could not confirm the exact wording of Microsoft's reasoning sentence (the "can't guess" phrasing is the search engine's paraphrase).
- Amazon's Alexa Design Guide proper (`alexa-design/relatable.html`, "Be Brief" principle page) was unreachable; only blog posts and the prompt-design doc were quoted.

---

## KQ2. Length guidance for spoken prompts (words, seconds, items) and Grice's maxims

### Takeaway
No vendor guide publishes a word or second count. Amazon's operative rule is the
"one-breath test" (read it aloud; if it needs a breath, cut), with a relaxation to "one to
two breaths" for multi-idea prompts; the only numeric rule found is Google Design's "no
more than three options" per spoken menu. Google frames all of this as Grice's Maxim of
Quantity ("not too much, not too little").

### Cited Findings
- One-breath test: "When writing what Alexa will say, read aloud what you've written. If you can say the words at a conversational pace with one breath, the length is probably good. If you need to take a breath, consider reducing the length." — [Amazon blog, Pass the One-Breath Test](https://developer.amazon.com/en-US/blogs/alexa/post/531ffdd7-acf3-43ca-9831-9c375b08afe0/things-every-alexa-skill-should-do-pass-the-one-breath-test)
- "While the entire response may require more than one breath, make sure you only take breaths between and not during ideas." Exceptions: storytelling skills, adventure games. — same.
- Five Benchmarks: prompts should be readable "in one to two breaths"; try to omit "2-5 words from every line of dialog". *(paraphrase)* — [Amazon blog, Five Benchmarks for Writing Dialog](https://developer.amazon.com/en-US/blogs/alexa/alexa-skills-kit/2019/08/five-benchmarks-for-writing-dialog-that-sounds-great-to-alexa-customers)
- Alexa Haus "Be Brief" checklist: active voice; responses readable in "one or two breaths". *(paraphrase)* — [Amazon, Alexa Haus: Be Brief](https://developer.amazon.com/alexa/alexa-haus/design-principles/be-brief)
- Rule of three: "Break down a single menu of many items into multiple menus of no more than three items each"; listeners expect spoken lists in threes. — [Google Design (Medium), The "Rule of Three" Also Works in Conversation Design](https://medium.com/google-design/for-conversation-design-three-is-greater-than-seven-54b03d25b101) (~2018)
- Third-party restatement of Google's principles: "When offering a choice, provide no more than three options." — [Voice Principles](https://voiceprinciples.com/) (secondary; not confirmed against Google's own docs)
- Google I/O 2018 example: a spoken list capped at 6 of 17 items "to reduce cognitive load" (design example, not a rule). *(paraphrase from search snippet)* — reported under [Google, Prompts](https://developers.google.com/assistant/conversational/prompts) search result
- Amazon Escape-the-Room case: "By limiting the customer to three options in the main flow of the game, we took something that could have been extremely overwhelming … and made it work for voice." — [Amazon blog, 4 Ways to Uplevel Your Skills](https://developer.amazon.com/en-US/blogs/alexa/post/2cda040c-b432-493c-92b2-842cf4c7aab6/hear-it-from-a-skill-builder-4-ways-to-optimize-your-skills-for-customer-engagemen)
- Cooperative Principle in Google's guide: four maxims; "The Quantity maxim concerns the quantity of information that we provide." *(paraphrase)* — [Google, Learn about conversation](https://developers.google.com/assistant/conversation-design/learn-about-conversation)
- Google blog on Quantity: the maxim means "we shouldn't talk too much, or too little." — [Google blog, How the Google Assistant masters conversations](https://blog.google/products/assistant/how-google-assistant-masters-conversationsand-you-can-too-holiday-season)
- Empirical counterweight: analysis of Alexa skill reviews found users cited responses that were *too short* as a reason for low ratings and did not complain of length; Relevance (not Quantity) violations were the most common problem. — [Human-AI Interactions Through A Gricean Lens, arXiv 2106.09140](https://arxiv.org/pdf/2106.09140)
- Spoken-first check: read spoken prompts aloud with TTS to catch written-style phrasing. — [Google, Write sample dialogs](https://developers.google.com/assistant/conversation-design/write-sample-dialogs)
- Serial-position: put the most important item first or last; after 10–15 list items the user cannot recall the first or second. *(paraphrase, UX blogs)* — [CareerFoundry, Cognitive load in voice design](https://careerfoundry.com/en/blog/ux-design/voice-ui-design-and-cognitive-load)
- W3C COGA voice-menu pattern: keep options few, pause before the option ("for the secretary (pause): press 1"), test with cognitively diverse users; no numeric cap given. — [W3C WAI, Voice menus pattern](https://www.w3.org/WAI/WCAG2/supplemental/patterns/o6p04-voice-menus)

### Inferences
- A conversational TTS pace is roughly 150 wpm and a comfortable spoken breath is a few seconds, so "one breath" implies on the order of 15–25 words per idea; "one to two breaths" ~30–50 words. **This conversion is my inference, not a published figure**; no source gave words or seconds.
- The "three items" rule applies to things the user must *choose among*. A narrative sentence naming four workstreams ("site, power, cooling, money") is prose, not a menu, and the rule does not strictly bind it; but 17 categories read aloud certainly violates it.
- Conflict to note: Microsoft (chat) leans toward showing a menu; Google/Amazon (voice) lean toward brevity and a narrow question. Rodge is both spoken and written, so the written channel can carry 3 starter chips while the spoken line stays to one or two breaths.

### Gaps
- No published words-per-prompt or seconds-per-prompt figure from Google, Amazon, Microsoft or Apple was found. The "one breath" heuristic is the only sanctioned measure.
- Cathy Pearl's *Designing Voice User Interfaces* (O'Reilly, 2016) likely carries prompt-length guidance, but no excerpt was retrievable.

---

## KQ3. Usability research on teaching capabilities without an exhaustive list

### Takeaway
NN/g's assistant studies show users settle on a narrow repertoire and ignore tutorials,
release notes and tips; their tutorial study found up-front instruction made tasks *feel
harder* without speeding them up. Academic CUI work defines discoverability as (a) knowing
what can be done and (b) knowing how to phrase it, and tests proactive example prompts and
context-aware question suggestions as the remedy, i.e. just-in-time, example-based hints
rather than an opening catalogue.

### Cited Findings
- NN/g 2018 assistant study: "both voice-only and screen-based intelligent assistants work well only for very limited, simple queries that have fairly simple, short answers"; "skills and actions proved pretty much useless in our testing." — [NN/g, Intelligent Assistants Have Poor Usability](https://www.nngroup.com/articles/intelligent-assistant-usability/)
- Companion piece: "users accessed only a small subset of the functionality available in the intelligent assistants" and "often had to memorize query formulations that worked"; "tutorials, release notes, and tips tend to be ignored by most users." — [NN/g, The Paradox of Intelligent Assistants](https://www.nngroup.com/articles/intelligent-assistants-poor-usability-high-adoption/)
- Diary study: in two weeks participants "struggled to find new things to do with their assistants"; people "rely on a narrow set of simple activities despite the numerous and much advertised skills." — [NN/g, Mental Models for Intelligent Assistants](https://www.nngroup.com/articles/mental-model-ai-assistants/)
- NN/g chatbot study (8 US participants): "today's chatbots guide users through simple linear flows, and our user research shows that they have a hard time whenever users deviate from such flows"; participants responded well to transparency because they "could calibrate both their expectations and their language"; menus of possible tasks appeared below the input or behind a hamburger icon. — [NN/g, The User Experience of Chatbots](https://www.nngroup.com/articles/chatbots/)
- NN/g tutorials study: participants who read tutorials "perceived tasks … as more difficult than those who skipped tutorials", with no difference in completion time; the same effect was seen with coach marks and instructional overlays. — [NN/g, Mobile Tutorials: Wasting Precious Onboarding Time](https://www.nngroup.com/articles/mobile-tutorials/)
- NN/g overlays: users must hold overlay instructions in memory, which fades quickly; recommendation is to "focus on a single interaction instead of explaining the whole interface". *(paraphrase)* — [NN/g, Instructional Overlays and Coach Marks](https://www.nngroup.com/articles/mobile-instructional-overlay/)
- NN/g on Amazon's AI features: "most of our participants scrolled right past this feature without noticing it." — [NN/g, Discoverability of AI Features](https://www.nngroup.com/articles/discoverability-ai-amazon/)
- NN/g on generative AI: the "articulation barrier" — users struggle to phrase requests to open-ended assistants; hybrid UIs (buttons + prose) help. *(paraphrase of title/abstract)* — [NN/g, Overcoming the Articulation Barrier](https://www.nngroup.com/articles/ai-articulation-barrier/)
- Kirschthaler, Porcheron & Fischer (CUI '20), "What Can I Say? Effects of Discoverability in VUIs on Task Performance and User Experience", DOI 10.1145/3405755.3406119: Wizard-of-Oz food-ordering study comparing proactive informational prompts against help-on-request ("What can I say?"). — [Nottingham repository](https://nottingham-repository.worktribe.com/output/4632840/what-can-i-say-effects-of-discoverability-in-vuis-on-task-performance-and-user-experience). **Results not retrievable** (abstract page blocked).
- Furqan, Myers & Zhu (CHI EA 2017), "Learnability through Adaptive Discovery Tools in Voice User Interfaces": DiscoverCal adapts discovery hints to context and performance so learnability persists beyond first use. — [Drexel repository](https://researchdiscovery.drexel.edu/esploro/outputs/conferenceProceeding/Learnability-through-Adaptive-Discovery-Tools-in/991019173777804721)
- Shen et al. (Adobe/CMU, arXiv 2412.10933, Dec 2024): "new users often struggle to ask effective questions, especially in emerging systems with unfamiliar or evolving capabilities"; proposes proactive, context-aware question suggestions per session, evaluated on Adobe Experience Platform assistant logs; claims improved usefulness and discoverability (no numbers in abstract). — [arXiv 2412.10933](https://arxiv.org/abs/2412.10933v1)
- IUI 2024 faceted skill-recommendation paper: users engage regularly with only "3-10 skills on average"; argues for discoverability through interactive conversational recommendations. — [ACM, Toward Faceted Skill Recommendation in IPAs](https://doi.org/10.1145/3640543.3645201)
- Discoverability defined as two parts: awareness of what can be done by speech, and understanding of how requests should be phrased. *(attribution in a citing paper; original source not identified)* — reported via [Improving the Discoverability of Interactions](https://dl.acm.org/doi/fullHtml/10.1145/3491101.3503813)
- CACM: skill discovery is hard because the "affordances" of virtual assistants are often unclear. *(paraphrase)* — [CACM](https://cacm.acm.org/?p=100959)
- Horizon CDT (Nottingham): smart-speaker users "settle on a set of commands" and do not try new features. *(paraphrase)* — [Horizon CDT blog](https://cdt.horizon.ac.uk/2020/06/24/supporting-discoverability-in-voice-interfaces)
- Practitioner guidance: "Try saying: set a timer for 10 minutes"-style overlays aid learnability without disrupting flow; introduce advanced functions gradually (progressive disclosure). — [Resourcifi, Voice UI design](https://www.resourcifi.com/insights/voice-ui-design/) (secondary)
- Google Cloud: when an answer finds nothing, "offer intelligent suggestions, alternatives, or prompt the user for clarification." — [Google Cloud blog, How to design conversational AI agents](https://cloud.google.com/blog/products/ai-machine-learning/how-to-design-conversational-ai-agents)

### Inferences
- The research consensus is that an up-front capability dump is not retained and may make the tool feel harder; what works is (a) a one-line scope statement so users can "calibrate expectations and language" (NN/g chatbots), (b) 2–3 concrete example asks, and (c) hints delivered at the moment they apply (e.g. "you can say 'skip' or 'why do you need that?'" the first time Rodge asks a question, not in the opener).
- For a 17-question intake, the discoverability problem is not *what* Rodge can do but *how to steer the intake* (skip, go back, change units, ask why). Those controls belong in just-in-time hints after the first question, per Furqan et al. and NN/g overlays.

### Gaps
- Kirschthaler et al. results (which condition performed better) could not be read.
- No peer-reviewed study specifically measuring opening-message length or capability-list length against task success was found.

---

## KQ4. Documented anti-patterns for welcome messages

### Takeaway
The anti-patterns that are actually documented by vendors are: the bare open-ended
opener ("How can I help you?" / "What would you like to do?"), repeating the assistant's
name after the user already invoked it, giving novice-level detail to repeat users, humour or
filler the user will hear every session, suggesting phrases the system cannot honour, and
sending the welcome more than once (per Microsoft). "Capability dump" as a named
anti-pattern appears in practitioner writing and is *implied* by Google's rule of three and
Apple's "remove details", but no vendor page states it in those words.

### Cited Findings
- Open-ended opener: "Don't start your bot with an open-ended question, such as 'How can I help you?'." — [Microsoft Learn](https://learn.microsoft.com/en-us/azure/bot-service/bot-service-design-first-interaction?view=azure-bot-service-4.0); bare "What would you like to do?" is Amazon's negative example — [Amazon, Design the Prompts](https://developer.amazon.com/en-US/docs/alexa/interaction-model-design/design-the-prompts-for-your-skill.html)
- Repeating the name: do not repeat the Action's name in the greeting; Apple: "Omit your app name from responses." — [Google, Greetings](https://developers.google.com/assistant/conversation-design/greetings); [Apple HIG, Siri](https://developer.apple.com/design/human-interface-guidelines/siri). **Conflict:** Amazon requires the skill name in the welcome ("must identify the skill"). The difference is platform mechanics (Alexa users need confirmation they reached the right skill; Google/Apple attribute the agent themselves). For Rodge, which owns its own surface, Google/Apple's reasoning applies: one mention at most.
- Same intro every session: Google's tapering ("that same detail can become frustrating to more experienced users") and "customize greetings for returning users"; Microsoft: welcome "the first time (and only the first time)"; Amazon: personalised "Welcome back" on return. — [Google, Greetings](https://developers.google.com/assistant/conversation-design/greetings); [Microsoft, bots-conv-personal](https://learn.microsoft.com/en-us/microsoftteams/platform/resources/bot-v3/bot-conversations/bots-conv-personal); [Amazon blog](https://developer.amazon.com/en-US/blogs/alexa/post/37e732b7-48fa-4940-9f12-9ffde7eeeaf8/alexa-skill-recipe-randomize-your-responses-to-add-variety-to-your-skil)
- Filler and jokes: "Avoid including unnecessary words or attempts at humor, because both can become irritating over time." — [Apple HIG, Siri](https://developer.apple.com/design/human-interface-guidelines/siri)
- Too many options: "no more than three items each" per spoken menu. — [Google Design, Rule of Three](https://medium.com/google-design/for-conversation-design-three-is-greater-than-seven-54b03d25b101); list too long → ask a narrowing open question instead — [Apple HIG, Siri](https://developer.apple.com/design/human-interface-guidelines/siri)
- Promising what you cannot do: phrases suggested in a prompt "need to be exactly supported by the interaction model" — [Amazon, Design the Prompts](https://developer.amazon.com/en-US/docs/alexa/interaction-model-design/design-the-prompts-for-your-skill.html); expectation mismatch "dampens engagement" — [Amazon blog, Set Clear Expectations](https://developer.amazon.com/en-US/blogs/alexa/post/0cbebd41-c4b3-433a-bf99-fb045e5cd5a7/how-to-set-clear-expectations-for-what-your-alexa-skill-can-d)
- Skipping the greeting: launching straight into instructions reads as rude. — [Google, Greetings](https://developers.google.com/assistant/conversation-design/greetings)
- Long text blocks violate Quantity: bots that "share too much in response to one query, or deliver long blocks of text" break the maxim. — [Landbot, Conversation Design guide](https://landbot.io/blog/guide-to-conversational-design) (secondary)
- Re-asking what repeat users already know/volunteer frustrates them. — [Google, Learn about conversation](https://developers.google.com/assistant/conversation-design/learn-about-conversation)
- Welcome to a large team channel is spam. — [Microsoft Learn, Proactive messaging](https://learn.microsoft.com/en-us/microsoftteams/platform/resources/bot-v3/bot-conversations/bots-conv-proactive)
- Practitioner "three core use cases then ask": Medium bot-introduction guide suggests presenting three core use cases, then asking how it can help. *(paraphrase; secondary)* — [tesstettelin, How to design the perfect bot introduction](https://tesstettelin.medium.com/creating-the-best-most-effective-chatbot-welcome-message-to-engage-your-users-from-the-start-37a80aa17c76)

### Inferences
- Rodge's current opener hits three documented anti-patterns at once: a long enumerated list (>3 items), identical for every session (no tapering), and no concrete first move. The brief-narrative redesign the owner wants is what the guides prescribe, provided it still ends by handing control back with a specific first question or 2–3 starters.
- A defensible skeleton, assembled only from the cited rules: [greeting, ≤1 breath] + [what Rodge does and what happens next, 1–2 breaths, no list beyond three nouns] + [one specific question or ≤3 starters] ; returning users get a one-line "welcome back" + resume point; steering commands ("skip", "why", "go back") surface as a just-in-time hint on the first question, not in the opener.

### Gaps
- No vendor page uses the term "capability dump"; the prohibition is reconstructed from the rule of three, Apple's "remove details", and NN/g's evidence that lists are not retained.
- The verbatim full text of Google's Greetings page, Microsoft's first-interaction page, Amazon's prompt-design page and all NN/g articles should be checked by hand once network access to those hosts is widened; quotations above are limited to what the search index returned.
