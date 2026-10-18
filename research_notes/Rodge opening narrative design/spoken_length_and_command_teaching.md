# Spoken first-utterance constraints and command teaching (Rodge opening narrative)

Method note for the writer: every host that carries the primary texts (developer.amazon.com, developers.google.com, nngroup.com, memory.psych.missouri.edu, nottingham-repository.worktribe.com, arxiv mirrors, ida.liu.se) returned "CONNECT tunnel failed, response 403" from the sandbox proxy, so no page was read in full. Every finding below comes from the text surfaced in WebSearch result snippets, which quoted the sources directly. Quotes are therefore short and page-level figures (e.g. participant counts) are sometimes missing; those are listed under Gaps. Figures labelled "rule of thumb" are vendor or practitioner guidance, not measurements. Rodge-specific arithmetic (marked DERIVED) is mine and is checkable by hand.

Rodge's parameters used for derivations: 150 wpm base × 0.95 rate = ~142 wpm ≈ 2.4 words/s. A 120-word cap is therefore ~50 s of audio. (DERIVED: 120 / 142 × 60 = 50.7 s.)

---

## KQ1. How much of a spoken message does a listener retain (items, seconds, words)?

### Takeaway
The defensible capacity figure for *unrehearsed* spoken material is about four chunks (Cowan 2001), not seven (Miller 1956, which Miller himself treated as a coincidence); the phonological loop holds roughly what can be articulated in about two seconds (Baddeley, Thomson & Buchanan 1975), and audition specifically privileges the *last* items heard (modality/recency effect). None of these is a "words retained from a 50-second TTS introduction" figure; no such measurement was found. TTS comprehension studies cluster at 150–180 wpm, with comprehension falling as rate rises, so Rodge's ~142 wpm is inside the comfortable band.

### Cited Findings
- Miller (1956), *Psychological Review* 63(2), 81–97, DOI 10.1037/h0043158: "the memory span of young adults is approximately seven items"; the limit applies to chunks, not bits; across three disparate tasks Miller "found the average limit to be seven items" and "called the match a coincidence". — [Wikipedia / secondary summary of the paper](https://wikipedia.com/wiki/Hrair_limit); [BYU history of psychology entry](https://books.byui.edu/history_of_psycholog/george_a_miller)
- Cowan (2001), "The magical number 4 in short-term memory", *Behavioral and Brain Sciences*: a central capacity "of about four chunks" in normal adults, across "verbal and non-verbal materials, visual and auditory presentation modalities"; Miller's seven "was meant more as a rough estimate and a rhetorical device than as a real capacity limit". The ~4 limit appears mainly "when rehearsal is hard". Dissent exists (some estimate five; some ~seven). — [Cowan BBS 2001 PDF (Missouri)](https://memory.psych.missouri.edu/assets/doc/articles/2001/cowan-bbs-2001.pdf); [Journal of Cognition review](https://journalofcognition.org/articles/387)
- Baddeley, Thomson & Buchanan (1975), word-length effect: span is "a direct function of the length of the items being retained"; the phonological loop "describes how much a person can say in roughly two seconds"; capacity "is set by how long it takes to say words, rather than the actual number of words". Decay interpretation is contested. — [Baddeley 2001 (Buffalo mirror)](https://cse.buffalo.edu/~rapaport/575/F07/baddeley01.pdf); [Themantic Education summary](https://www.themantic-education.com/ibpsych/2021/10/08/memory-effects-the-working-memory-model/)
- Modality effect: "In free and serial recall, the modality effect appears as an exaggerated recency effect when lists are heard rather than seen"; "the recall advantage for auditory lists is found at the end of the list and is absent at earlier serial positions". Beaman & Morton (2000) argue part of the effect is an artefact of recalling terminal-item sequences. — [Wikipedia: Modality effect](https://en.wikipedia.org/wiki/Modality_effect); [Beaman & Morton 2000](https://johnmorton.co.uk/wp-content/uploads/2014/11/2000-beaman-cognition.pdf)
- Commarford, Lewis, Smither & Gentzler (2008), *Human Factors* 50(1), 77–89: the "five or fewer IVR menu items" guideline "doesn't actually follow from Miller's paper"; "Users of the broad-structure IVR performed better and were more satisfied than users of the deep-structure IVR. This effect was more pronounced for those with low working memory capacity." — [UCF record](https://stars.library.ucf.edu/facultybib2000/233)
- Counter-evidence: "user recall of menu options in IVR systems was significantly impaired when five or more options were presented (Le Bigot et al., 2013)"; Wolters et al. (2009) found reducing option count did not help appointment recall. — [cited in arXiv 1810.06828, "The State of Speech in HCI"](https://arxiv.org/pdf/1810.06828)
- TTS rate (native vs non-native listeners, banking product descriptions): rates of 155 vs 178 wpm; "A faster rate lowers comprehension for both native and non-native listeners but does not influence the persuasiveness of the message." — [Western Sydney University record](https://researchers.westernsydney.edu.au/en/publications/synthesized-speech-intelligibility-and-persuasion-speech-rate-and/)
- TTS rate (aphasia, newspaper text): tested at 113, 154 and 200 wpm; earlier work found "better paragraph comprehension ... when presentation rate was 120 wpm rather than 150 wpm". — [PMC7231913](https://pmc.ncbi.nlm.nih.gov/articles/PMC7231913)
- TTS vs natural, ageing (dissertation): rates 127 and 188 wpm; "Both young and older participants had better comprehension when listening to synthetic speech than natural speech"; younger adults did better at the slow rate. — [UCF ETD 1813](https://stars.library.ucf.edu/etd/1813)
- Time-compressed synthetic speech: "the greatest adverse affect being found for synthetic speech comprehension" as compression rises (Lebeter & Saunders). — [UVic WPLC](https://journals.uvic.ca/index.php/WPLC/article/view/5673/2199)
- Preference norms: "Sutton et al. found both age groups are comfortable with a 150 to 200 word-per-minute (wpm) speech rate"; "Von Berg et al. reported that adults prefer ... an average of 157 wpm". — [Aldholmi et al., Interspeech 2021 (KSU PDF)](https://faculty.ksu.edu.sa/sites/default/files/aldholmi_etal21_interspeech.pdf)
- Human conversational rate: Language Log measured a telephone-corpus mean of 172.7 wpm (SD 27.23); blog norms of 120–150 wpm conversational and 150–160 wpm audiobook are uncited rules of thumb. — [Language Log](https://languagelog.ldc.upenn.edu/~myl/languagelog/archives/002637.html); [VirtualSpeech (rule of thumb)](https://virtualspeech.com/blog/average-speaking-rate-words-per-)
- Shneiderman (opinion, not a controlled result): speaking draws on the same auditory/working memory as thinking. — [Naughton blog quoting Shneiderman](https://memex.naughtons.org/?p=323)

### Inferences
- A 50-second, 120-word TTS opening is far beyond anything working memory holds verbatim; the listener will retain a gist plus, by the recency effect, whatever is said *last*. Put the one thing they must act on (the invitation / what to say) at the end, not the middle. (Inference from modality-effect findings above.)
- DERIVED: at ~2.4 words/s, Baddeley's ~2 s loop is ~5 words of verbatim audio; four Cowan chunks is a defensible ceiling on *distinct ideas* per spoken turn (capabilities, method, outcomes, how-to-interact is already four).
- Rodge's ~142 wpm sits below the 155 wpm condition where comprehension was still acceptable and inside Sutton's 150–200 wpm comfort band; there is no evidence that slowing further buys comprehension for typical adults (that 120-vs-150 finding is an aphasia population). Rate is not the lever; length and structure are.
- Commarford vs Le Bigot conflict: the resolution consistent with both is "few items per turn, but do not fix that by adding depth"; for an opening narrative the practical reading is a single flat turn with ≤4 ideas.

### Gaps
- No study measured how many words or seconds of a synthetic-speech *introduction* a listener retains. The item-count literature is about lists, not narrative prose.
- Participant counts and effect sizes for the Western Sydney and aphasia TTS studies were not in the snippets (pages blocked).
- Cowan's auditory-specific sub-figures not retrieved (PDF blocked).

---

## KQ2. Documented upper bound for a spoken prompt before comprehension or patience drops (vendor and VUI-book guidance)

### Takeaway
Neither Google nor Amazon publishes a word or second limit; both publish qualitative tests. Amazon's is the "one breath" test (one Alexa page loosens it to "one or two breaths") with the mechanical fix of cutting 2–5 words per line; Google's is "Keep it short ... get to the point and get out of the way", one question per turn, and overview-in-speech / detail-on-screen. The "three to five options" menu limits are practitioner rules of thumb; the one peer-reviewed test (Commarford 2008) found breadth beat depth.

### Cited Findings
- Amazon, "Pass the one-breath test": "a response that can be said out loud without taking a breath is probably the right length"; most interactions "don't want a skill to drone on with options or descriptions in a single response, with storytelling and adventure games as exceptions". Lists: introduce with "a short lead-in and pausing between items"; lengthy data "should go to the Alexa app instead". — [Amazon developer blog](https://developer.amazon.com/blogs/alexa/post/531ffdd7-acf3-43ca-9831-9c375b08afe0/things-every-alexa-skill-should-do-pass-the-one-breath-test)
- Amazon, "Five Benchmarks" (Evahoe, 2019): "a prompt should be about as long as a human could say in one breath"; remedy is to "trim 2-5 words from every line of dialog that fails that test". — [Amazon developer blog](https://developer.amazon.com/en-US/blogs/alexa/alexa-skills-kit/2019/08/five-benchmarks-for-writing-dialog-that-sounds-great-to-alexa-customers)
- Amazon Voice Design Guide, "What Alexa says": for step-by-step content "the entire response may require more than one breath, but breaths should fall only between ideas, not during them". — [Amazon design guide](https://developer.amazon.com/fr/designing-for-voice/what-alexa-says/)
- Amazon Alexa Haus "Be brief": responses "a person can read in one or two breaths", active voice. — [Alexa Haus](https://developer.amazon.com/alexa/alexa-haus/design-principles/be-brief)
- Google Conversation Principles: "Keep it short. Respect users' time. Get to the point and get out of the way." — [principles.design](https://principles.design/examples/google-conversation-principles)
- Google "Learn about conversation": keep turns "brief and optimally relevant from the user's point of view"; "saying too much is as uncooperative as saying too little"; "prompting the user with only a single question at a time"; shorter reprompts preferred. — [Google](https://developers.google.com/assistant/conversation-design/learn-about-conversation)
- Google "Informational statements": "Use the prompts to give an overview, and use the visuals to provide additional detail." — [Google](https://developers.google.com/assistant/conversation-design/informational-statements)
- Practitioner rule of thumb (unnamed voice-design book, ISBN 9781098119591): "keep the menu list to three items or less and ... menu depth to three levels or less". — [Wristers listing](https://www.wristers.nl/boek/9781098119591)
- Practitioner rule of thumb (IVR vendor): "ideal is around three to five menu options". — [Quicksprout](https://quicksprout.com/ivr-menu)
- Alexa APL pager component: "no more than 6 or 7 items" (screen, not speech). — [Amazon APL blog](https://developer.amazon.com/en-US/blogs/alexa/alexa-skills-kit/2019/02/how-to-design-with-apl-components-for-new-voice-first-experiences-in-your-alexa-skill)
- Cohen, Giangola & Balogh (2004) *Voice User Interface Design* covers "error recovery and universal commands" and has chapters "Designing Prompts" and "Maximizing Efficiency and Clarity"; text not retrievable. — [Pearson listing](https://pearson.com/store/p/voice-user-interface-design/P200000009303/9780321185761)
- Pearl (2016) *Designing Voice User Interfaces* has a section "Help and Other Universals"; text not retrievable. — [O'Reilly](https://oreilly.com/library/view/designing-voice-user/9781491955406)
- Harris (2004) *Voice Interaction Design* (Morgan Kaufmann, 288 pp.); no prompt-length passage surfaced. — [Eyrolles listing](https://www.eyrolles.com/Loisirs/Livre/voice-interface-design-9781558607682)
- Myth-check: "if you're asking whether to limit voice menus to seven items, something has already gone horribly wrong". — [thinkinsights](https://thinkinsights.net/print/pdf/node/30065); [Stephanie Walter on 7±2 misuse](https://stephaniewalter.design/blog/your-menu-doesnt-need-millers-7±2-rule/)
- NN/g (Budiu & Laubheimer, 2018): assistants "work well only for very limited, simple queries that have fairly simple, short answers. Users have difficulty with anything else." Qualitative study, 17 participants reported secondhand. — [NN/g article](https://www.nngroup.com/articles/intelligent-assistants-poor-usability-high-adoption/); [NN/g video](https://www.nngroup.com/videos/intelligent-assistants-where/); [Boing Boing summary (participant count)](https://boingboing.net/2018/07/24/sirius-cybernetics-corp.html)
- Older IVR users: "confusing choices, speech rate, and length of options" accounted for most problems (Dulude 2002); a 74-participant review of four government IVRs found the commonest weaknesses were "terminology and too many options in the menus". — [Yucentrik](https://yucentrik.ca/en/blog/2015-09-17/best-design-practices-in-designing-ivr)
- Anecdotal only: one developer caps spoken replies at ~12 words with details in a follow-up. — [DEV Community](https://dev.to/kenimo49/alexa-vs-siri-vs-google-assistant-3-voice-ux-tricks-i-stole-for-my-sub-300ms-agent-7oa)

### Inferences
- Rodge's 120-word cap is roughly five to eight "breaths" by Amazon's test (DERIVED, assuming a breath-length clause of ~15–25 words; that clause length is itself a rule of thumb, not measured). Amazon tolerates multi-breath responses only for narrative/storytelling content and only with breaths between ideas; a narrative opening is the permitted exception, but it must be written as separate sentences, one idea each.
- A spoken opening of ~50 s is an order of magnitude beyond what either vendor's guidance treats as normal for a single turn. The guidance-consistent shape is: short spoken turn (one or two breaths) + the rest on screen; or, if the owner insists on a spoken narrative, structure it as four one-idea sentences ending with the invitation.

### Gaps
- No vendor publishes a words- or seconds-per-turn number; "one breath" is unquantified in the sources.
- The actual text of Cohen et al., Pearl and Harris on prompt length and universal commands was not reachable; the report should not attribute specific numbers to them.
- ISO 9241-154:2013 (IVR UI design) scope confirmed but clause text not available; the Indian adoption IS 16595 (Part 154) is identical and may be easier to obtain. — [ISO](https://www.iso.org/ru/standard/52172.html); [BIS](https://services.bis.gov.in/tmp/1734846294.pdf)

---

## KQ3. Teach global commands up front or just-in-time? (universal commands, escalating/tapered prompts)

### Takeaway
The one controlled comparison found (Kirschthaler, Porcheron & Fischer, CUI 2020) showed that both automatic prompting and on-request ("What can I say?") help beat a no-help baseline on task performance and usability, with no significant difference between them, but most participants preferred on-request help for longer-term use. Vendor guidance converges on: name the help command once in the first-visit welcome, keep it short for returning users, and otherwise teach commands at the moment of error via escalating ("you can say ...") prompts; patents and IVR practice say a universal-command hint should play about once per session and taper thereafter.

### Cited Findings
- Kirschthaler, Porcheron & Fischer (2020), "What Can I Say? Effects of Discoverability in VUIs on Task Performance and User Experience", CUI '20, DOI 10.1145/3405755.3406119, Wizard-of-Oz food-ordering task: compared automatic informational prompts vs help only on asking "What can I say?" vs baseline. "Both strategies beat the baseline on task performance and self-reported usability. No significant differences were found between the strategies, but a majority of participants preferred the 'What Can I Say?' strategy if they were to use the VUI more frequently." Authors call for distinguishing "initial use and longer-term use in the selection of a discoverability strategy". Measures: time, errors, turns, stages completed. — [Nottingham repository](https://nottingham-repository.worktribe.com/output/4632840/what-can-i-say-effects-of-discoverability-in-vuis-on-task-performance-and-user-experience); [dataset](https://rdmc.nottingham.ac.uk/handle/internal/8307); [Horizon CDT summary](https://cdt.horizon.ac.uk/2020/06/24/supporting-discoverability-in-voice-interfaces)
- Amazon "Best practices for the welcome experience": "the first greeting should describe the skill's capabilities" instead of asking an open question; the first-visit sample "mentions the help command, and ends with an open question"; returning users get a brief "Welcome back to MySkill". — [Amazon developer blog](https://developer.amazon.com/blogs/alexa/post/cdbde294-8e41-4147-926f-56cdc2a69631/best-practices-for-the-welcome-experience-and-prompting-in-alexa-skills)
- Amazon "Design the prompts for your skill": a welcome prompt "must identify the skill and leave the session open with a prompt"; the help response "should list supported phrases the user can say" and name the skill. — [Amazon docs](https://developer.amazon.com/en-GB/docs/alexa/interaction-model-design/design-the-prompts-for-your-skill.html)
- Nuance VoiceXML universal commands: a small set that works everywhere; "help" "may play different prompts at different stages of the application, to let the user know what to say next"; after a return-to-menu command, state where the caller is going. — [Nuance docs](https://docs.nuance.com/nvp-for-speech-suite/appdev/vxml-univ.html)
- Tapering (patents): a universal-command hint such as "cancel" is secondary and "usually plays only once per session, since the command may be available in many places"; tapering shortens "you can also press one" to "or press one" on second occurrence. — [US 7573986](https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/7573986)
- Manning *Voice UI Systems* ch. 13 lists "Escalating prompts" and "Tapered prompts" as distinct recovery strategies, with rapid reprompt, backoff and max-error counts. — [Manning livebook](https://livebook.manning.com/book/voice-ui-systems/chapter-13)
- Automotive error-recovery study (2019): of ask-repeat, re-prompt and "you can say", participants preferred ask-repeat and "you can say" over plain re-prompt. — [Springer Professional / ACM 3349263.3351513](https://www.springerprofessional.de/doi/10.1145/3349263.3351513)
- Google reprompt guidance: give "a broader explanation when re-prompting", do not blame the user, do not repeat the same prompt. — [Google deck on SlideShare](https://www.slideshare.net/greenido/vui-design)
- Onboarding lists fail (patent observation): command lists "presented during onboarding, when users are not engaged in any particular task or action, often are closed by users before being thoroughly and completely reviewed". — [US 11132174](https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/11132174)
- Srinivasan et al. (IUI 2019): "display contextually relevant command examples as users interact with a system". — [Tableau research PDF](https://tableau.com/sites/default/files/2023-01/discover-nl-iui19.pdf)
- Myers, Furqan & Zhu, DiscoverCal (CHI 2017 EA): adaptive VUI that "adapts based on contextual relevance and user performance in order to extend learnability beyond initial use". — [Drexel](https://researchdiscovery.drexel.edu/esploro/outputs/conferenceProceeding/Learnability-through-Adaptive-Discovery-Tools-in/991019173777804721)
- KaraokeVUI (Yoshimura, CHI 2022 EA, DOI 10.1145/3491101.3519902): shows spoken words filling blanks over valid phrases; results not in snippet. — [OpenAlex](https://api.openalex.org/works/doi:10.1145%2F3491101.3519902)
- ETSI ES 202 076 defines "a minimum set of spoken commands for controlling the generic and most common functions of ICT devices"; "does not cover dialogue design issues"; ETR 096 (1993) included "always provide help". — [Standard.no listing](https://online.standard.no/en/etsi-es-202-076-3); [W3C list thread on ETR 096](https://lists.w3.org/Archives/Public/public-cognitive-a11y-tf/2016Apr/0031.html)
- Hura (CHI 2002 workshop), "Where Am I and What Can I Do? Menus and Help in Speech-Enabled IVRs" — practitioner lessons; text not retrievable. — [ida.liu.se](https://www.ida.liu.se/~arnjo82/chi-ws-02/papers/hura.doc)

### Inferences
- Evidence supports *one* short up-front mention of a single escape/help command (that is what Amazon's first-visit sample does and what the tapering patents assume), with the full command set taught just-in-time: "you can say ..." on the first non-understanding, and a help universal that is context-sensitive. Listing "skip", "go back", "stop" and "help" all up front is the onboarding-list pattern the patent literature reports users abandoning.
- For a returning user the welcome should drop the teaching entirely (Amazon), which argues for Rodge detecting first visit vs returning.
- Kirschthaler's preference result suggests that for a tool used repeatedly (an engineering assistant), on-request help scales better than automatic prompting, but neither strategy is harmful; the harmful condition is none.

### Gaps
- No study was found that isolates "teach N global commands up front" vs "teach at first relevant moment" as its manipulation; Kirschthaler is the nearest and compares automatic vs on-request, not up-front vs later.
- Participant count and effect sizes for Kirschthaler not in snippets; dataset page exists.
- ES 202 076's actual command list (whether it includes "stop", "help", "go back") not confirmed; standard is paywalled.

---

## KQ4. When the utterance is both spoken and shown as transcript, how should the two differ?

### Takeaway
Google, Amazon and Microsoft all say the same thing: write the spoken prompt first and for a screenless listener, then *condense* it into the display prompt rather than duplicating it; put options in either speech or chips, never both; speech gives the overview, the screen carries detail, lists and anything long. A verbatim transcript of a 120-word spoken opening is explicitly the anti-pattern.

### Cited Findings
- Google "Scale your design": three response components — spoken prompt ("The content your Action speaks to the user, via TTS or pre-recorded audio"), display prompt, chips. "Start with the spoken prompt and then condense it to create the display prompt"; "avoid simply duplicating spoken prompts"; "Most of the time, the same spoken prompt can be reused on devices like smart displays"; chips "should include any options offered in the prompts so the user can quickly tap them". — [Google](https://developers.google.com/assistant/conversation-design/scale-your-design)
- Google "Visual components overview": "Visuals are meant to supplement the conversation and therefore are not required for every turn"; cards/carousels are "Perfect for scanning and comparing options ... useful if you're presenting detailed information". — [Google](https://developers.google.cn/assistant/conversation-design/visual-components-overview)
- Google "Suggestions": "Suggestions should not appear in both the spoken prompt and the chips, because that makes the spoken prompt unnecessarily time consuming"; on screens, "Popular answers belong in the chips, and if there are multiple categories, one example of each". — [Google](https://developers.google.cn/assistant/conversation-design/suggestions)
- Google "Informational statements": "Use the prompts to give an overview, and use the visuals to provide additional detail." — [Google](https://developers.google.com/assistant/conversation-design/informational-statements)
- Amazon APL: on-screen text "do[es] not need to exactly match the text to speech Alexa is reading, but should add context"; "lead with voice, but make use of touch"; touch "should not be required to use or progress through a skill"; experience must still work on voice-only devices. — [Amazon APL blog](https://developer.amazon.com/en-US/blogs/alexa/alexa-skills-kit/2019/02/how-to-design-with-apl-components-for-new-voice-first-experiences-in-your-alexa-skill); [10 tips](https://developer.amazon.com/en-US/blogs/alexa/alexa-skills-kit/2018/11/10-tips-for-designing-alexa-skills-with-visual-responses)
- Amazon one-breath post: lengthy data (phone numbers etc.) "should go to the Alexa app instead". — [Amazon](https://developer.amazon.com/blogs/alexa/post/531ffdd7-acf3-43ca-9831-9c375b08afe0/things-every-alexa-skill-should-do-pass-the-one-breath-test)
- Microsoft Adaptive Cards `speak` property: "simple text or SSML fragment" for "the entire card", with per-element speak for on-demand reading; "When designing for speech, you should think about how to verbally describe the content" differently from the visual; Cortana guidance (discontinued 2020): "Use as few words as possible and put the most important information up front." — [Microsoft Learn: Adaptive Cards speech](https://learn.microsoft.com/en-us/adaptive-cards/authoring-cards/speech); [Cortana design guidelines (historical)](https://learn.microsoft.com/sv-se/windows/apps/design/input/cortana-design-guidelines)
- Dual-modal memory basis: Baddeley's model holds acoustic-verbal and visual material in separate stores, and a geometry study found performance "significantly improved when the verbal and image representations were respectively presented in auditory and visual modes". — [Xu, DePaul, dual-modal presentation studies](https://condor.depaul.edu/sxu/Publications/C9_AnEmpiricalStudyOfDualModalInformationPresentation.pdf)
- Older adults, online info: benefit of added audio "depended on a person's cognitive resources and the demands of the current task, and overall the voice did not change accuracy or speed". — [Gerontechnology](https://journal.gerontechnology.org/currentIssueContent.aspx?aid=919)

### Inferences
- For Rodge the guidance-consistent split is: speech = a short narrative overview ending in the invitation; transcript/display = a condensed version plus the things speech is bad at — the command words ("skip", "go back", "stop", "help") as visible chips/affordances, and the example questions. That keeps the spoken track short and makes the control vocabulary persistently visible instead of memorised.
- A transcript that shows exactly what was spoken is acceptable as a *record* (accessibility), but the *display prompt* the user is meant to act on should be shorter and structured; the two are different objects in Google's model.

### Gaps
- No empirical study measured retention of a simultaneous spoken + identical-text introduction; the redundancy-vs-complement question for *narrative* openings is covered only by vendor guidance.
- Google's Actions pages are legacy (Actions on Google was sunset); no current Gemini-era multimodal design doc was found.

---

## KQ5. Framing an open-ended invitation so users know what to ask

### Takeaway
Every guide found says the same: do not end on a bare "What would you like to do?"; seed the invitation with a few concrete examples (Google: "a few randomized examples", "examples are better than instructions"), or bound it with a short list of options (Amazon), and on screens put examples in chips, one per category. NN/g's 2018 study found users had to work out for themselves when the assistant was useful and how to phrase queries, which is the failure a seeded invitation prevents.

### Cited Findings
- Google "Suggestions": "provide examples of conversational phrases the user could say", "offer a few randomized examples"; "Examples are better than instructions", e.g. a range like "between 2 and 5". — [Google](https://developers.google.cn/assistant/conversation-design/suggestions)
- Amazon prompt docs: "Open-ended prompts can be answered in many unpredictable ways, so prompts should ask specific questions or provide a list of options"; example rewrites "How will you be traveling?" into "plane, train, car, or bus". — [Amazon docs](https://developer.amazon.com/en-GB/docs/alexa/interaction-model-design/design-the-prompts-for-your-skill.html)
- Amazon welcome best practices: "Don't" example is a bare "What would you like to do?"; "Do" example names the skill, mentions help, ends with an open question after stating capabilities. — [Amazon blog](https://developer.amazon.com/blogs/alexa/post/cdbde294-8e41-4147-926f-56cdc2a69631/best-practices-for-the-welcome-experience-and-prompting-in-alexa-skills)
- Google: "prompting the user with only a single question at a time". — [Google](https://developers.google.com/assistant/conversation-design/learn-about-conversation)
- NN/g 2018: users "have to consider when the voice assistant will be useful and when it is better not to use it and select the wording of the queries", the opposite of the computer adapting to the person. — [NN/g article](https://www.nngroup.com/articles/intelligent-assistants-poor-usability-high-adoption/); [vc.ru summary](https://vc.ru/design/60509-chto-ne-nravitsya-polzovatelyam-umnyh-golosovyh-pomoshnikov-v-google-assistant-alexa-i-siri)
- HandProxy (arXiv 2025): "discoverability remains a gap even in flexible speech interfaces"; a participant suggested "listing possible next actions after each step". — [arXiv 2503.10029](https://arxiv.org/pdf/2503.10029)
- Kirschthaler et al.: automatic example prompts and on-request examples both beat no examples (see KQ3). — [Nottingham](https://nottingham-repository.worktribe.com/output/4632840/what-can-i-say-effects-of-discoverability-in-vuis-on-task-performance-and-user-experience)
- Myers et al. (CHI 2018 workshop): let users adapt commands to their own phrasing. — [CEUR Vol-2082](https://ceur-ws.org/Vol-2082/paper_13.pdf)

### Inferences
- For Rodge: end the spoken opening with one question seeded by two or three domain examples ("for example, the DSCR at a 32-degree liquid loop, or the cost of free-cooling hours in Riyadh"), one per capability category, and show the same examples as tappable chips; do not also read the full list aloud (Google's no-duplication rule). Randomising the examples across sessions is Google's explicit recommendation.
- "Ask me anything about X" without examples is the "Don't" case in both vendors' guidance.

### Gaps
- No measured conversion/engagement figures were found for seeded vs unseeded open invitations; the evidence is vendor guidance plus the Kirschthaler result on example prompts.
- The NN/g article's own text (participant count, verbatim findings) was not reachable; the 17-participant figure is from a secondary report.
