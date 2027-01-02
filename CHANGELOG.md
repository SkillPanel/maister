# Changelog

Notable changes per release, newest first. Anything you have to *do* on upgrade day is called out
under **Upgrading**; read that section before you install a new version over a project with work
in flight.

## Unreleased

### New in 3.2.0-beta.50

- **You can have a settled choice asked again.** Say "I didn't choose that" or "ask me that one again". The run takes back
  the answer it had on record, shows it beside the question and waits for yours; the work stays. If yours is another one and
  later steps came after the recorded one, you choose whether to keep them or stop the run, and the next checkpoint names
  what was kept. Approvals, accepted risks and choices the run made itself are not asked again, and it says why.
- **Links in an imported folder no longer hang or crash a run.** A file or folder a link points at is copied as a real file
  or folder. A link that leads back to itself skips that source, and the message names the link.
- **An import no longer copies a file from outside the project** through a link whose text goes up a folder after another link.
- **An import that fails keeps the earlier copy.** The new one takes its place only once it is whole.
- **A folder with a link to nothing is now skipped whole**, and the message names the link. Remove or mend it, then import again.

### New in 3.2.0-beta.49

- **One cause, one line.** When a check finds the cause of a risk you already have on the list, both stand on one line of
  the checkpoint, and each keeps its own words under More details. A risk you saw before is then no longer counted apart.
- **You can take an acceptance back in typed words.** "I do not accept the risk that two commands can lose a reservation"
  puts that risk back on the list, also after later steps went on. The sentence has to say "the risk" and the whole of it,
  and nothing else. Where it says "risk" and anything is in doubt, the risk stays accepted and the session asks you once
  what you meant; a sentence without that word can go unread.
- **The next checkpoint says which risk you accepted**: `You accepted "Two commands can lose a reservation".`
- **Fewer needless questions.** An answer that only holds the word "accept" asks you nothing, a late acceptance asks about
  the one risk it names, and risks with one cause are asked about once each.
- **"-5" and "5" are no longer the same number** when you accept a risk in typed words.
- **Updating a branch and starting a second check try once more outside a sandbox that blocks git.** The session asks your
  permission first. If you say no, the branch update goes on and says what is missing: the run's start commit stays where
  it was, or no result file was written. A second check can't start without git, and you are told so.
- **The dashboard names and counts open risks as the question does.** In a second check it could show fewer, and say "before
  the next step" where the question said "Settle first". There it now lists the same risks and reads "8 open risks". A
  choice you have not answered is counted apart, as "1 open choice".
- **The dashboard no longer shows a settled risk as open.** One that you accepted, or that a proof settled, could still stand
  as open at an earlier step, and one that two steps named was counted twice. It now stands once, as last said, and a
  step's row counts only its open risks. A risk that a later step only calls settled, with no answer of yours and no proof, stays open.

### New in 3.2.0-beta.48

- **Under a driver, a risk you read at one checkpoint is only counted at the next.** It was listed in full at every
  checkpoint, and one that could pass by itself was asked each time. This needs a driver that keeps what it asked.
- **A risk you accept in typed words counts at a step's own question too**, by the same strict rule. Recorded after the
  checkpoint had its answer it accepts nothing, and the session is now told so and given the question to ask you.
- **A question about a risk no longer fails because its id is too long.** With a long step or risk name the session was
  given an id the question form refuses.
- **On Codex a question waits for you when the picker is missing.** A session that finds only the question tool that does
  not wait now writes the question and its options as a message and stops until you reply.
- **Checks in a sandbox that hides git try once more outside it.** In a worktree on the Antigravity CLI the reviewers often
  worked without the list of changed files. The session now asks your permission to read it outside the sandbox, where
  the CLI offers that; if you say no, the check goes on without the list, as before.

### What's new

- **A risk that could harm somebody no longer leaves the list without a word.** A point marked as able to hurt
  somebody's access, data, money or a promise, or as a fault, and a choice left to you, could drop off the checkpoint, the
  dashboard and the closing message when a later step left it out, called it a follow-up or ran again. It now stays on all
  three until a step says what shows it is settled, or you answer or accept it. A checkpoint lists such a risk before
  the harmless ones that are as pressing, up to three risks in all and as far as there is room, and counts the rest:
  "+2 more, both could harm somebody, under More details." A line that stands for other risks with the same fix says it
  too: "(2 more points have the same fix, both could harm somebody, 1 is your choice)". One you have gone past at a checkpoint is only counted from
  then on: "2 risks you already saw at an earlier checkpoint, 1 of them now in other words, under More details." With a
  graver harm it is listed again.
  - *Closing one:* you can at any later question about it. "Accept the risk and list it" closes it when the question
    held its words and any graver harm said since you last read of it, so an answer about something else closes nothing.
    Another way to mend it is no news and asks you nothing again. Typed at a checkpoint that lists the risk in full, "I
    accept the risk that two commands can lose a reservation" closes it too, as long as it says the whole risk, where
    only what stands in brackets may be left out, says nothing else, and the risk has not changed since you read it.
    With any other word, such as a condition or a request, it closes nothing, and the session is given the question to
    ask you, once, where the sentence shares a word with a listed risk. This reads English sentences only.
  - *After you send a step back* its accepted risks are asked about once more, with the question printed for the session.
    Risks with the same fix are asked about in one numbered question, as far as there is room, and one answer closes those
    it held. Another answer later opens a risk again. A question that only mentions the risk closes and opens nothing.
  - *A checkpoint that passes by itself* is asked while such a risk of an earlier step was never shown to you, and says why.
  - *Limits:* the marks come from the step or the check, so a risk nobody marked behaves as before, and a proof is recorded
    and shown, not verified. The same matter raised under two names is listed twice. A run started earlier keeps such a
    list from the first step that speaks of the risk.
- **Questions on Codex 0.180 keep the explanation under each option.** That version lists only a newer question tool,
  which shows an option's name and nothing more, and keeps the full picker among the tools a session has to search for.
  Sessions often took the listed one. They are now told to look for the full picker first, which rests on the session
  following the instruction. `$maister:init` now says that the picker works from the next session on, and Codex no longer
  refuses the first start of an `Explore` helper for the capital letter in its name.
- **Two commands on one run no longer lose each other's entries.** When two sessions worked on one run, or a command
  ran beside a step, two writes close together kept only the later one's entries, without a word, or one was refused. A
  write now waits until the other is done, and both are in the run; you send nothing for it. After 15 seconds a write gives
  up, changes nothing and names the process it waited for; a step's brief is printed all the same. What a command that was
  killed left behind is cleared by the next write, and never shows in git. On Windows a write also tries again for a
  moment when another program has the state file open, where it was refused at once. Where no lock can be made, such as in a
  read-only folder, a write works as before and says so. Editing the state file by hand is not covered, nor is a session
  on an older version. A driver can also send `write-state --based-on` with the digest the new `state-digest` prints,
  and the write is refused when the run has changed since.
- **Documents name files from the project's root.** Plans, reports and test results often held paths such as
  `/Users/<name>/shop/src/books.mjs`, so the account name went along with every document you shared. Every step is
  now told to write `src/books.mjs`, and `~` for a path in the home folder outside the project, also in a command it
  quotes. This rests on the session following the instruction: nothing checks the documents, and those already written stay
  as they are. The run's own machine files, such as its state and a driver's requests, still hold absolute paths, since
  they are opened from there.
- **The plan checkpoint names the part it asks about more clearly.** For a run that builds one part of a larger
  delivery it asks "The plan for “Billing” is ready. Build it?", where it asked "Billing's plan is ready. Build it?".
  A part's name can be a whole phrase, so it stands in quotation marks.
- **A quick design ends with what gets built, in order.** The decision record's last section was called "Proposed
  issues or slices". Its list now follows the order to build in, which rests on the session following the instruction.
- **The last step has one name: "Finishing up".** It was "Finalization" in development, migration and performance,
  "Completion" in product design and "Final summary" in research. The dashboard, the checkpoints and the docs now use
  one name, and the choice that leads there reads "Finish up", or "Continue to finishing up" in research. Step and
  option ids are unchanged, so your overlays keep working. A run started earlier goes on either way: it shows the new
  name when the plugin's files were replaced, the old one where the older plugin is still in place. The workflow
  reference page now also quotes each checkpoint's question as you are asked it.
- **A checkpoint asked again after your change says so.** It repeated the question of the first time, as if your note
  had been lost. When a checkpoint comes back because of a change you asked for there, the built-in workflows now ask
  "The plan is back after your note. Approve it?", each in its own words, in the terminal and under a driver. The
  words do not claim that everything was changed: the lines under the question say what was. When the run builds one part of a larger
  delivery, the part's name stands in front of the plan's question. A workflow of your own gives such questions under
  `display.revised_asks`; a checkpoint without one asks as before. A run started earlier takes the new words when
  the plugin's files were replaced, and keeps the old ones where the older plugin is still in place.
- **A change that was made says what is different.** The checkpoint said "3 done" and nothing more. A step you sent
  back is now asked for one plain sentence on every line of your change, also on a line that is done, and the
  checkpoint's first question lists them: "Fewer groups: done — The plan now has three groups instead of five." Lines
  not done come first, three lines at most; the rest are under More details. Writing the sentence rests on the
  session following the instruction; when one is missing the run warns the session, and a done line without one is only
  counted. At a checkpoint with much to show, the done lines make room first and may then be only counted in both places;
  the file More details names holds them all.
- **A line of your change that was not done stays in sight.** At a crowded checkpoint it could be missing from the
  first question and from More details alike, with only "1 not done" to show for it. It now stays ahead of the second
  and third open risk, and gives up its reason before it goes itself. More details leaves out the lines that were
  done first, where it left out the last ones you wrote.
- **A line of your change is brought up to date by the step that finishes it.** When your change sent several steps back,
  only the first replied, so the checkpoint kept saying "partly done — the brief is corrected next" after the brief
  was corrected. A later step is now shown what is still unfinished and may reply to that line again, and the
  checkpoint shows the newest reply. A later reply never turns a finished line back, and one given for an earlier
  change, or by a step since skipped or run again, is not shown. That a step replies again rests on the session; it is
  reminded once, when the last step before the checkpoint closes and a line still reads as an earlier step left it.
- **A choice you answered no longer stands open beside its answer.** When a step sent an open choice with its ways in
  another field than the document's line has them, the run recorded it twice and your answer closed only one of the two.
  Both forms are now read as the one choice. Runs recorded before keep what they hold until the step is written again.
- **A point left for a later step ends with that step.** "The publish step settles this" was listed as open again once
  that step had ended, also when it had settled it. The step is now shown each point left for it, and the checkpoint
  shows what it, or any later step, last said of the point. When nobody said anything the point stays open and says
  so: "settle it now: it was left for Publish, which ended without saying what became of it". In a workflow of your own
  that runs another as a step, that run is shown the points too, and what it says of them comes back. The engine
  matches a point by its name or its exact words; that a step speaks to it at all rests on the session, which is
  warned when it did not.
- **The gap analysis checkpoint asks in plain words.** "Approve gap analysis?" is now "Here is what is missing or wrong
  today. Go on from this?" in development and "Here is what has to change to get to the new setup. Write the
  specification from this?" in migration, in the terminal and under a driver. The step keeps its name elsewhere, and
  an overlay that gives the checkpoint a title of its own still asks that title. A workflow of your own words such a
  question under `display.asks`; one without it asks the title as before.
- **A second request inside your answer is not dropped without a word.** You answered an open choice with "18:00, and say
  in one sentence who is affected", and only "18:00" was passed on. An answer that says more than the option is now
  kept whole for every later step and checkpoint, and it still counts as that option. When an answer to an open choice is in your own
  words, the step that records it is shown them again and told to do what else they ask, or to tell you plainly that it
  does not. The document's Key Decisions are to hold only the part that answers the choice, where the whole answer used to
  be asked for. The engine keeps the words it is sent; that the session sends all of them, and does the rest or says so,
  rests on the session following the instruction.
- **One choice asked in two steps is listed once.** A step could ask an open choice again in other words, and the
  checkpoint then listed your answer twice. When both carry the choice's own name and the same answer, only the later
  one is listed. Where the answers differ, or the steps used a name of their own, both stay, since they may be two
  questions.
- **More details keeps an open risk when there are many answers.** With eight long answers, the open risks could be
  missing from the first question and from More details alike. More details now first leaves out which steps each way
  skips, where the first question listed them, so that at least one risk has room. It also says how many more risks
  the brief's file holds, which it left out when it had cut the list. Risks and answers long enough to fill the question can still
  push the last risk out.
- **No question is too long to be asked.** With many answers, notes and risks at once, More details could pass the
  length Claude Code takes, and the question was refused. Every checkpoint and decision question now stays within it
  whatever its parts hold: counts and lists nothing waits on go first, the open risks last, and More details names what
  is missing, open risks and what is held for your approval first, and the file that has all of it.
- **Development's next steps put the review of the diff before the commit.** The closing message listed the commit first.
- **Documents are told to say "chosen by a person" instead of "your answer".** A report or a brief said "you" for
  whoever chose, though others read it too. Every writer is now told to use the neutral words, no name, and to
  credit the person only with what they said: when you typed "a few days", the 7 days are the document's. This
  rests on the session and its writers following the instruction. What is said to you in the session, at a
  checkpoint or in a question still says "you", and documents already written stay as they are.
- **A detail you left out is no longer credited to you.** You typed "A few days", the report's 7 days were filled in,
  and the document was told to say all of it was "chosen by a person". The session is now told to send the detail
  apart from your words, and the line handed to the document reads "A few days — chosen by a person; 7 days, as the
  document recommends". The checkpoint still shows both together, and answers recorded before read the same way when
  they say "as the document recommends". That the session sends the detail apart, and that the document takes the
  line as written, rests on the session following the instruction.
- **You see the answers you approve.** A checkpoint listed your answers to its open choices only while it still had one
  to ask, so you could approve a report without ever reading the 7 days filled in for you. The question that asks for
  the approval now lists each choice answered at that checkpoint, or inside a step it closes: "You chose: How long is
  a book held? A few days (7 days, as the document recommends)". An answer to any other question of a step is listed too
  when a detail was filled in; the rest are counted, as before. Where the
  question runs out of room, your own words are shortened first, never the question or a detail filled in, and what
  still does not fit is counted. More details lists the same answers: when it runs out of room there, the finding you
  read in the first question goes first. A checkpoint with no such answer lists none; its
  More details may name the files on one line, so that the open risks keep their room.
- **An answer said again keeps the first time it was given.** A step that records your answer a second time may
  write it as the option's name with "(Recommended)" after it, in quotation marks, with its description, or as the
  option's id, or leave out which question it answers. Each of these is now read as the same answer, so the first
  time stays. Other words are another answer, whatever option id comes with them. Under a driver the name of
  the person who gave it stays too, and no warning says the answer is not theirs. An option's id or description is
  recognised only where the run still holds the question's options. Another answer, or the same one with a time of
  its own, still counts as a new answer, except for what a driven run leaves out, below.
- **A step's own record no longer replaces your answer.** You answered "7 days"; a step that later recorded "14 days"
  as its default, or as a decision of its own, wiped your answer out, and the checkpoint listed the question as
  settled by the run. Your answer now stays whole, at the terminal and under a driver, also when the step runs
  again, and the session reads a warning naming the answer that was kept. The same holds for a pick the host made
  and for a choice the project's settings would settle. When a change you asked for may hold another answer, the warning says
  to record that one as yours, in the words of your note; that the session does so rests on it following the
  warning. The step's own decision is recognised by the question's id and words; one it words another way
  stands beside your answer, as before.
- **Your answer at a checkpoint is no longer replaced by the run's own.** You chose to continue to the audit; a later
  write that recorded a default, or a decision of the run's or an audit's, at that checkpoint put it in place of
  yours without a word, and the run could then skip the audit you had asked for. A write that sent the checkpoint's
  decisions without your answer dropped it too. Your answer now stays whole, at the terminal and under a driver,
  with what it set, and the rest of the write is recorded; the session reads a warning when a record of the run's
  own was left out. Changing your mind, a change you ask for and a checkpoint asked again work as before, except that
  under a driver a new answer needs a name, below.
- **An answer taken from your change's note keeps the time of the note.** Under a driver, an answer a step took from
  the note of the change you asked for could be recorded with no time. When it comes without one, names you, and your
  note holds its words, it now takes the time you asked for the change, and the choice it answers when the step left
  that out. Where the choice cannot be told, it is recorded as sent, with neither. A time the step put on it itself
  stays.
- **A checkpoint no longer proposes what you have already chosen.** After the choices were answered, research still
  opened with "Proposed: …", which could be the way that lost. Once you answer a choice a step raised, a headline
  that opens with "Proposed", "Recommended" or "Suggested" says "Chosen: …" instead, and such sentences leave
  the summary, at the checkpoint and on the dashboard. A proposal worded another way is not recognised; research is
  told to state findings there, which rests on the session following the instruction.
- **A summary no longer calls a choice open after you answered it.** A checkpoint could still say "both points are
  still to be chosen" above your two answers. Once every choice it speaks of is answered, such a sentence, or the
  end of one, is left out at the checkpoint, in a driver's request and on the dashboard; the run's record keeps it.
  It goes only where it counts the step's choices or repeats one's question. One in other words, or one that says
  more, stays as written.
- **The checkpoint counts the requirements the specification has now.** An audit could add two after the summary
  said "with 7 requirements". The engine reads the number from the document, for the checkpoint and the dashboard,
  where the summary plainly states a total, "with 5 requirements and no change to the export" and "; 6
  requirements with tests" included. A phrase that goes on another way, such as "with 2 requirements nobody had
  asked for" or "; 3 requirements with tests, 2 without", stays as written, so an old number can remain there, and so does a
  text with two such numbers. The rest of the sentence is the session's: the
  audit step is told to send it corrected when a fix changed what it says.
- **An approved specification says its stories are confirmed.** After you approved it, its page still read "5 stories
  · 5 not confirmed". Once a person continues past the checkpoint, the stories it listed read "confirmed" and "by
  approving the specification". A drafted story the checkpoint did not list stays not confirmed, since nobody was
  shown it. A stop, a send back and a continue taken by the project's settings confirm none. The Markdown file and an
  explainer written before the approval keep their own words.
- **Stories have names in development too.** The specification checkpoint listed each story under a key such as
  `user-story-quiet-night`, or the bare `quiet-night`. It now reads "Quiet night", as do the specification's page
  and the dashboard. A driver's request carries the same words. The documents and the run's record keep the key. Steps are told to use
  the name in decisions, risks and the explainer, which rests on the session following the instruction.
- **A product design's documents no longer name who chose.** The finished brief said "chosen in v001 by" and an
  account name. The step is no longer handed the name with the chosen direction, and is told to leave it out of the
  brief and the explainer; that part rests on the session following the instruction. The page of the design
  decisions says "a person" for a person's choice, so it still differs from the run's own and holds for whoever
  opens the file. The name stays in the run's record, and under a driver the dashboard shows it.
- **A wide table or drawing on a page shows that it scrolls.** A shadow stands at the side that has more, over
  the whole height, also behind code in a drawing or a table cell. A table's first column stays in place and
  marks its edge with a line instead.
- **The session is reminded to tell you when one sentence may have settled a second question.** What
  you type for one open choice can settle another. The run now reminds the session whenever it
  records your own words for a choice it may not have asked, naming the question and the answer
  taken, and gives the sentence to tell you. It does so for a listed answer too when the choice's turn had
  not come. When its turn had come, it does so only where the answer was recorded within seconds of the question
  being printed, too soon for you to have been asked; a session that takes longer over it is not reminded.
  Telling you rests on the session, which often says little or nothing. The checkpoint lists the
  answers to its open choices under "You chose", also when it asks you to approve, so check them there before you
  do. On Claude Code the run cannot always see whether a question was asked, so the session
  may be reminded of one it did ask.
- **On Copilot CLI, one press of Enter no longer accepts a product decision.** A question that may
  decide what the product does, a decision area, an open choice of a report, or a checkpoint with
  nothing recommended opens on "No answer yet". That is never recorded as your answer. The answers
  stand below it, a recommended one still marked. Asking the question again rests on the session.
  A question known not to change the product, and every other checkpoint, still opens on the
  recommendation.
- **A label uses later words of a name before it falls back to a number.** "What a renewal gives" and
  "When renewing is refused" were labelled "Area 1" and "Area 2"; they now read "Renewal" and
  "Refused". A choice a report leaves open is labelled by its own question, "First text" or "How
  long", where each of them read "Choice". Two labels shown together still differ, and a number or
  "Choice" is left only when no word fits.
- **Advice written before your answers goes, whatever it recommended.** A step's reason could still
  call a choice open that you had just answered. When it recommended a change, or nothing at all,
  the reason is now dropped as your answer is recorded, as it was already for going on. What it
  recommended stays, and the session is asked to judge it again. A reason that still holds is gone
  too until it does.
- **Under a driver, an answer copied without its time no longer counts as yours.** A step could put
  your name on a question nobody asked and leave the time out. It is now recorded as the run's own,
  with a warning, and an open choice it claimed to settle is asked at the next checkpoint. Your answer
  said again by a later step stays yours; other words for it that a later step sends without a time never
  replace it.
- **Under a driver, other words never take the place of your answer without a warning.** A step could send "Every
  week" for a question you had answered with "7 days", under your name, or with no name, and your answer was gone.
  Now yours stays with its name and time, the other words are not recorded, and the warning quotes both. A new
  answer still replaces the old one when it comes with a name and a time of its own, for somebody else with the name of
  who passed it on, or from the note of a change you asked for. This holds for an answer a step sends as an option, and
  for your own answer sent again under another name without a time, which would have been given your time.
- **Under a driver, a name alone no longer replaces your answer at a checkpoint.** You chose to continue to the audit; a
  later write that sent another option under your name, or somebody else's, with no time of its own took its place without a
  word. Your answer now stays with its name, its time and what it set, the rest of the write is recorded, and the session reads a
  warning. An answer still replaces yours when it has a time of its own, when the request a driver answered holds it, or when
  somebody named passed it on for another person. The same option sent under another name is taken as before.
- **Under a driver, your answers to open choices stay with your approval.** When the session closed a checkpoint with
  something you had not sent, a default or an option without a name, your own answer was taken from the request instead, but not
  when you had answered open choices in the same reply: then the session's entry stood, and the choices you had answered
  were recorded as left open. Now your answer is recorded with your note, and so are the choices; only the ones you did not
  answer are left open. An answer to a choice that cannot be recorded is named in a warning, and the rest is recorded.
- **Under a driver, an approval keeps your name and your note.** While your answer stood only in the request a driver answered,
  closing the checkpoint with that option and no name recorded the machine's account name and lost your note, as the entry
  below still says of 3.2.0-beta.36. That no longer happens: your name, the time and your note are taken from the request.
- **Under a driver, an answer without a name no longer replaces yours at a checkpoint.** You chose to continue to the
  audit; a later write that sent another option as a person's, with no name, took its place under the machine's account name.
  Your answer now stays with its name, its time and what it set, the rest of the write is recorded, and the session
  reads a warning. The same option sent again without a name changes nothing once your answer is in the run's
  record; while it stands only in the request a driver answered, closing the checkpoint with that option and no name
  records the machine's account name and loses your note. One passed on for somebody needs the
  name of who passed it on. The same holds for an entry with no option, only words: words that say another option, or
  that are sent as a person's with no name, are left out. When your answer stands only in the request a driver answered, and the
  session wrote another one without a name beside it, yours is now taken from the request, with your note. An answer that
  comes in through a request, or with a name and a time of its own, still replaces yours.
- **Under a driver, your answer said again no longer gets the machine's account name.** Sent again with no name and
  another time, it could be recorded as given by whoever's account the run uses. Your name and the first time now
  stay, with a warning. The same holds when the question comes back in other words under the same name. An
  answer passed on for somebody, sent without the name of who passed it on, no longer gets it either: it never
  replaces an answer that is held, and one to a question nobody had answered is recorded for that person, with the
  fixed word "operator" where the name of who passed it on belongs. The dashboard then shows only the person it
  was given for.
- **Under a driver, a choice nobody asked you stays open.** A step could put your name on an open choice with a time
  none of your answers has, or without saying which question it answers, and the choice read as settled by you. It is now
  recorded as the run's own, with a warning, and the next checkpoint asks the choice. An answer somebody passed on
  for you, one from the note of a change you asked for, and one to a question the step did ask stay yours. The engine can tell only
  where the item names a choice the run holds open; your name on anything else is taken as sent, and so is a choice sent with the time of an
  answer you gave at another step.
- **A question you answered inside a step is less likely to come back at the checkpoint.** A report
  could mark a choice in one wording and the step ask it in another, so you answered it twice. The
  run now prints the words and the name of each open choice a report marks before the step asks. The
  step still has to use them; when it does not, the checkpoint asks.
- **Under a driver, an answer copied onto a question nobody asked no longer counts as yours.** A step
  could put your name and the time of your answers on a question of its own. That is now recorded as
  the run's own, with a warning, and an open choice it claimed to settle is asked at the next
  checkpoint.
- **The example for a complete answer names an hour.** The rule for the answers you are offered showed
  one that left the time open, "until the morning". It now says "until 9:00".
- **Steps are told what to do with a detail you leave out of a typed answer.** They and the checkpoints
  are now to use the recommended detail and tell you which one, and to ask once, right away, when nothing was
  recommended. This rests on the session following the instruction.
- **Steps are told to say so when one sentence answers two questions.** When what you type also settles
  another open choice, a checkpoint is told to say so before it records it, and a step never to make
  up a question you were not asked. This rests on the session following the instruction, and
  it may tell you only afterwards.
- **A recommendation to go on no longer calls a choice open that you just answered.** Its reason was written
  before your answer. The reason for going on is now dropped as your answer is recorded, and the
  session is asked to judge the recommendation again.
- **The label over a question names what it is about.** A long label was cut to its first words, so
  "Held, no claim yet" became "Held, no", or it read "Question 2". A label that does not fit now gives
  way to the question's own short name, "Held text", and a cut never ends on a word such as "no" or
  "when".
- **The line above several questions reads right for every step.** On a host that asks through a form,
  it could say "Answer all 4 to continue decide the rules for the shop." It now says "This step goes
  on once all 4 questions are answered." A driver gets the same line.
- **Finishing a research no longer promises an end while a choice is open.** The option said "the research ends
  with it", or in an older version "the run closes with it", and right after it that a later step asks you about the
  choice you left open. It now says what you accept: "Accepts the report as the result of the research." The ways to finish after the
  brainstorming and the design read the same way, and approving a product brief no longer adds "the run then closes".
  Where the run goes next stands in the option's name and the line that opens with "Next", as before.
- **An open point at a checkpoint starts with a capital.** It read as written, often in lower case. A
  name in code, a path or code at its start keeps its own spelling.
- **A product design's stories have names.** The problem statement and the checkpoint's list opened each
  story with a key and "(drafted)". Steps are now told to open it with a short name in plain words, to
  state a decision without the account that made it, and to say in an offered answer what people see,
  not an error code.
- **A page no longer prints UTC beside local times.** A document's page showed UTC wherever its script did
  not run. The time now appears only as the reader's own; without scripts the line leaves it out.
- **The dashboard shows how each requirement came out.** The verification card lists the requirements not
  met, with the issue or the step that found it, then the ones not confirmed; the met ones fold away.
- **The answers you are offered carry their details.** A choice could offer "a set limit" and then
  come back to ask which one. Steps are now told to write the details into each answer, "until 21:30,
  then hold it until 9:00", and to offer the two to four likeliest when there are many combinations.
  An answer can still miss a detail, which a later step may then ask for. You can still answer in
  your own words.
- **Quick design asks about mockups only when a screen is affected.** When no option changes what a
  screen shows or how it is laid out, the question is gone. The decision still says that no mockups
  were made and why, and you can still ask for them in your own words.
- **An open point you went past is not listed again at every checkpoint.** In the terminal, the next
  checkpoint counts it, "1 open point you already went past, under More details", and lists what is
  new. It is listed again when its text or the change it proposes is different, and a reason to stop
  is always listed. Documents now repeat such a point word for word, so it does not come back in a
  document's new words; a later step's new words are the next entry. A driver still gets every point, as before.
- **An open point keeps its name when a later step words it anew.** You went past "The tone is uneven."; a later step
  wrote "The opening's uneven tone puts readers off." and it came back as a new problem. An open point now has a name
  in the run's record, printed for every later step and carried in a driver's request as `point`. When a step sends the
  name, the point stays the one you know: counted under "already went past" if you did, and shown in its newest
  words, or as handled later or settled when the step says so. That a step sends the name rests on the session
  following the instruction. A name sent with a matter that shares no word with the point is not believed: the item is listed as new,
  with a warning; one that shares a word is taken as sent. Points recorded before are compared by their words, as before.
- **A "Yes" to one question no longer settles another.** An answer could count for a different open
  choice of the same step because it happened to fit one of its ways: "Yes" to a dark mode could
  settle who may delete customer records. Fitting one of the ways is no longer enough: the other
  choice stays open and is asked at the next checkpoint.
- **An answer to an audit's finding is not asked for twice.** When a report marks the finding as a
  choice in the same words, your one answer settles both.
- **A question about a project with no tests says so in one short sentence.** "This project has no
  tests to run." replaces a line that ran to several hundred characters and could be cut in the
  middle. Why, and where a test command was looked for, is whole under More details.
- **Tests the project names no command for are run when one command plainly fits them.** Until now the
  same project could come back as passed in one run and as a problem in the next. The language's own
  test runner, the project's build tool, or the installed framework the project depends on, is used;
  nothing is installed or guessed. The results and the report say which command ran and that the project names none, with a
  note that starts no fix.
- **Tests that could not run are reported the same way each time.** When the one command that fits a
  project's tests is not installed, does not start or finds no test, the report names it, says that
  it did not run the tests and why, and what would put it right. It no longer also says that the
  tests "ran with" it.
- **What a test run leaves behind is listed, never deleted.** Build output, caches, coverage and
  files a test or check command rewrote stay where they are, and the test results name what is new
  or changed. It is no issue and changes no result. When the run ends, those files are left out of
  the commit it makes or suggests, unless the change needs them.
- **A file your tests rewrite is no longer put back.** When a test run rewrote a file git tracks, a
  plan could ask for its committed content to be restored, and edits of yours in it would have been
  lost. Such a file now stays as it is, is left out of the commit and is named. One the change must
  update, such as a snapshot, is still committed.
- **A commit carries the prepared message and nothing more.** The commit a run makes or suggests uses
  the message file as it stands. A co-author line your CLI adds by default is left out, unless you or
  your project's instructions ask for one. `/maister:quick-bugfix` does the same, and so does
  `/maister:update-branch` for its merge commit.
- **Under a driver, a question asked in the first second after midnight UTC works.** A request made in
  that second was refused.
- **Under a driver, the next checkpoint tells you when a reply to your change was updated.** This is for
  a change you asked for in a whole question set, which a terminal does not offer. After you answer a
  follow-up, a step may still update what it said of a line of your change. The checkpoint now lists
  each such line, better or worse, with what it was before: "now not done (was done)", and why. Lines
  whose result did not change are not repeated.
- **A choice asked before the checkpoint says what became of your change.** With a product choice still open,
  that question comes first and also offers to go on, but it did not say what became of your change.
  It now says so, "You asked for 3 changes: 2 done, 1 not done", with the lines still open, also after
  "Ask me first" and on each further choice.
- **For drivers: interface 3.18.** The `tests` of an `update-branch` result may carry
  `command_by_runner: true`, when the project names no test command and the test runner chose the one
  in `command`. A gate checkpoint's `no_tests` now holds the reason and the places
  uncut; the request's question opens with its first sentence only.
  A line of `asked` may carry `before`, the result the person last read: `done`, `partly`,
  `not_done` or `not_said`. It is on every line listed only because its reply changed, and on no
  other; a line without it belongs to a change listed in full. A recorded reply may carry it too.
  Keys added only.
- **A project with no tests to run is no longer reported as a test failure.** In a documentation
  project, for example, every run carried a failure no fix could remove. The lint, build and other
  checks still run. The checkpoint, the dashboard, the report and the work log say that the project
  has no tests to run, why, and where a test command was looked for, and the checkpoint recommends
  going on as usual. It is never shown as passing. `/maister:update-branch` reports it the same way.
- **Tests that should run and cannot stay a problem.** A test command that does not start, a suite
  that finds no test, and tests with no one command that plainly fits them are each reported as a
  problem, and so is any case of doubt. A fix is also no longer marked as confirmed when the tests that should
  confirm it did not run.
- **For drivers: interface 3.17.** `verification_context.suite_run` may be `no_test_command`, with
  `suite_search` as `{reason, looked_in}` beside it, and the dashboard data carries both. A gate
  checkpoint may carry `no_tests`, one sentence its request's question opens with, and the tests of
  an `update-branch` result may carry `search`. A driver that lists the values of `suite_run` adds
  this one. Keys and a value added only.
- **A run whose state file holds a name Maister never writes is not resumed.** Step and option names go
  into the commands a run prints, so a name put there by hand could run as a command of its own. The
  message says where the name is, and nothing in the run's folder is changed.
- **On Windows, the commands a run prints work in Git Bash and PowerShell.** Paths in them are now
  written with `/`, because Git Bash dropped every `\` from a path without a space and the command
  failed. On every system, the few printed commands that left a path with a space unquoted now quote it.
- **A path with a special character no longer breaks a printed command.** A path holding `$`, `;`, `&`,
  an apostrophe or any other character a shell acts on is now quoted, as one holding a space already
  was. Bash, zsh, Git Bash and PowerShell all read it as the path it is, and run nothing named in it.
- **An odd line in a workflow file no longer hangs a run.** A line with very long runs of blanks in a
  workflow, an overlay, a guide, the project's config, a run's state file or its work log is now read
  or refused at once. Ordinary files read exactly as before.
- **INDEX.md has a size guide of about 16 KB.** Past it, the docs check warns and the next refresh
  shortens the entries that run long, and names them.
- **A plan no longer takes a near miss for a test.** "Already guarded" names a test only when it would
  fail in that very situation, and a failure that "cannot be produced" still gets its case. A builder
  that leaves such a case without a test says what it tried.
- **Under a driver, a change you ask for in a whole question set is answered line by line too.** Until now this worked
  only for a change at a checkpoint. The step is asked each line of your note and replies to each:
  done, partly or not done, with the reason. The questions it asks next show the replies. When it asks
  nothing more, the next checkpoint shows them. When a step owes you both, your checkpoint's lines
  come first and the question set's follow in the same list.
- **An answer to an open choice in that note counts as yours,** on the same proof as in a checkpoint's
  note, so you are not asked it again.
- **Under a driver, your newer answer stands over your older note.** When a follow-up asks about a choice your note had
  settled and you answer it another way, the step can no longer put the note's answer back in its
  place. The older one is left out with a warning. A change you ask for after that wins as before.
- **Under a driver, a step can update its reply to a line of such a change.** A line it called "partly" because it still
  had to ask you the rest can now become "done" once you have answered, until the step closes. A
  reply that could belong to more than one line is left out with a warning.
- **For drivers: interface 3.16.** A follow-up question request and its checkpoint may carry `asked`
  and `asked_more`, in the shape and limits of a gate request. A recorded reply to a question set's
  change carries `round` and `attempt` where a reply to a checkpoint's carries `gate` and `revision`.
  Keys added only.
- **A plan names the cases it tests instead of a number of tests.** Each group lists the situation, the
  action and the expected result, or says "No tests" with the reason and the check used instead. Each
  requirement has a line saying what checks it. Documentation and settings no longer get tests to
  meet a number, and a closing test group appears only for a case that needs several groups finished.
  A rule is tested once, where it is decided; a command or page that uses it is tested only for what
  it can get wrong itself, and the builder adds a test only for something the plan missed, and says
  what. A test that nothing else changes uses sample data with something to lose, a second record
  included. A failure, a refused permission, a second try or odd data that gets no case is listed with
  the reason, so you can see what was left out. A row in a table of values counts as a test and needs
  a fault only it would show. The plan's page shows each group's cases under its test step. A change
  you ask for at the implementation checkpoint is planned the same way.
- **A fix gets a test that fails because of the fault,** or a stated reason why no test can reach it.
  The plan says what the code does today instead. This now covers faults found in the final review,
  and the plan of a bug fix uses the failing test already written instead of asking for a second one.
  `/maister:quick-bugfix` takes a check before and after the fix when no test can reach the bug.
- **A planned case with no test is never dropped silently.** When no test can reach a case, the work says
  why and what it checked instead. When it gives no such answer, it is sent back once, and you are asked
  about the case by name only when it is still open. A run nobody can ask goes on without the test.
  Each case left without a test is marked "Not tested" in the plan and listed as an open problem at the
  next checkpoint; the rest of its test step counts as done. When a later group tests the case after
  all, the plan names that test instead and the case is no longer an open problem. You are no longer
  asked about a group whose plan says it has no tests.
- **Your project's own testing rule wins** over the built-in one, whether it asks for more tests or fewer.
- **The simplicity review names needless tests.** It is a line in the report, never a question, and
  says which other test covers the same thing; nothing is removed unless you choose it.
- **New built-in testing rule: Test Every Fix.** New projects get it. In an existing project, run
  `/maister:standards-update --built-in` to be offered it. The quick commands follow it once
  your project's standards hold it.
- **A change can carry answers to open choices.** When you send a step back and also choose a way for an
  open question, the choice is recorded as your answer, the change sends the step back, and the step
  that runs again reads your choice as settled. It asks again only when it changes the question.
- **A change you ask for is read line by line.** Write one point per line. The step that runs again is
  asked every line and replies to each: done, partly or not done, with a sentence on it. In the terminal,
  each suggestion you choose is a line of its own.
- **The next checkpoint says what became of your change,** such as "You asked for 3 changes: 2 done, 1
  not done", with the lines still open first under it and all of them under More details. A line the step
  did not answer says so. Nothing you wrote is dropped: a long note is kept whole, and the checkpoint
  says how much it leaves out.
- **Each way of an open choice says what it changes.** Every built-in step writes it, so you choose
  between results and not between names. A choice recorded without it is still asked, and the run
  prints one warning naming the ways.
- **It is written down which open points need an answer.** An open point that names a choice and its
  ways needs one; any other open point is a note, and nothing waits on it.
- **For drivers: interface 3.15.** A gate request and its checkpoint may carry `asked`, a list of
  `{line, text, result?, reason?}` in the order sent, with `result` one of `done`, `partly` and
  `not_done`, and `asked_more`, how many lines past the limit are not listed. An answer's `note` takes
  one point per line and no new key. `gate_answer.note_limits` gives the limits, 20 lines of 1000
  characters; `state.summary_change` declares the step's replies, `change_replies`, with reasons of at
  most 300 characters; `choices.open_note` says which open points need an answer. Keys added only.
- **A choice you settle in the note of a change counts as your answer.** The step that runs again gets
  the record ready to send for each choice still open, with your name and the time you sent the change,
  and fills in only your words. A choice recorded so is not asked again; one the note does not name
  stays open. When the recorded words are not in your note, the run prints a warning to check them. In
  Copilot's terminal such an answer no longer reads as the host's own pick.
- **An answer is never taken off you without a word.** When a step sends an answer as yours and nothing
  shows you gave it, the run still records it as its own, or as the host's, and now prints a warning:
  which question, on which step, and what is missing. For a choice settled in a change's note the warning
  holds the corrected record.
- **An open choice is not lost when a step runs again.** A choice you have not answered stays open when
  the step leaves it out of its open items, also when it took the line out of its document, and a
  warning names it. A step closes one that no longer matters by listing it as work for later or as an
  accepted trade-off.
- **After you ask for a change, the run no longer names the next step.** The write that records your
  answer says that the change comes first.
- **Product design's first checkpoint asks only whether this is the right problem.** It offers "Yes,
  design for this problem", correcting the scope, revising the problem, or "Settle one small design
  question instead". Whether a feature specification is written is no longer asked: the problem step
  decides it from the scope, or from a parent run asking for one, and says so in plain words. A
  parent that already approved the problem skips the checkpoint and the first-look question, and the
  direction checkpoint keeps "The problem is wrong · correct the scope" listed, with the problem
  statement and the personas always on its review list, after the alternatives and before the scope.
- **For drivers: product design's checkpoints.** `problem-approval` no longer offers
  `brief-with-screens` or `brief-with-spec`: its one continue is `approve-problem`, beside
  `correct-scope`, `revise-problem` and the `use-quick-design` stop, and it sets no value; the
  outcome is the `problem` step's `with_spec` value. The definition's new `problem_approved` input
  skips `problem-approval`, which is then recorded skipped and never requested. `direction-approval`
  offers `correct-scope` (a revise that re-runs from the intake).
- **A mockup turn no longer refreshes a stale grounding pack.** It draws on the reference pages as
  they were sealed, records the pack stale, and names the stale pages it drew on in its notes and in
  each such screen's notes panel in the shell, with a count of the others; run
  `/maister:mockup-studio --ground` to check and refresh them. A missing pack is still built, and a
  missing page still added.
- **`--ground` checks each stale page before it redraws it.** A small, fast agent reads the page beside
  the change to its files since the pack was sealed; a page whose change cannot show on it (logic,
  tests, comments, types) is taken as current again with no redraw, and the closing line names it as
  re-sealed. A page whose sealed content git no longer holds is drawn again as before, and `--all`
  skips the check.
- **A page `--ground` redraws takes its strings along.** When the visible copy of a redrawn page
  changed, its entries in the pack's strings file are updated with it, so later mockups no longer
  read the old labels, and the pack's `last_build.strings` is true for that build.
- **A question's triage must be an object.** A session that sends a question's triage as a plain
  word, such as a decision's id, is refused with the shape to send instead, so a driver never reads
  past the question.
- **A fix after the browser checks is checked narrowly.** Verification re-checks only what the fix
  changed, with the spec and code-risk reviews over the fix's own diff, and goes back to a full review
  only when the fix is large or reaches files its findings did not name. Both reports say what was run
  again and why.
- **The engine decides which browser scenarios run again.** After a fix, or when you run the browser
  checks again, it lists the scenarios that failed or could not be staged, the ones your note names,
  and the ones whose files changed since the last browser checks, by the fix or by hand. The whole set
  runs only with a stated reason: the list came out empty, your note asks for all of them, or shared
  code or a file no scenario names changed. The comparison starts from the code those checks ran on,
  which the engine now records as they end; a run whose checks ended on an earlier version is compared
  with its last review. The browser report now records the files behind each scenario, so the first re-run
  after a fix on an older report runs the whole set.
- **For drivers: interface 3.13.** Two mockup-studio verbs, `ground-diff` and `ground-reseal`, with
  their refusals; `last_build` may be of the kind `reseal` and carry `resealed`; `ground-status`'s
  `existing` may carry `stale_pages`; a manifest screen may carry `base_stale`; `finish` takes
  `--root`. `gate-brief`, `gate-request` and `write-state` may refuse `question-triage-invalid`: a
  question's `triage` must be an object with a `class`. `review-brief` takes `--recheck=fix` with
  `--fix-scope`, and its brief may carry `recheck_widened`; every brief carries `built_at`. A new
  engine verb, `browser-scenarios`, prints the browser scenarios a re-run runs again, with two
  refusals. Keys added only.
- **Each answer at a checkpoint says what it leads to.** An option no longer names the next step's
  title ("Runs handoff next."); it says what the answer does for you, such as "Sends the
  specification back with your note, then asks you again."
- **A checkpoint's summary is only the summary.** Rerun counts, the run's folder and the dashboard
  path are left to the details, and a long summary ends at a whole sentence instead of a "more
  characters" note.
- **A checkpoint asked before anything runs says no filler.** It no longer says there is nothing to
  report yet, and a workflow can give it its own headline and reason.
- **Each checkpoint names the document it asks you to approve first** on its Review line, and its
  Done line says what that document settles.
- **Sending a checkpoint back keeps what you first saw.** The earlier question and explainer are kept,
  and the dashboard links each earlier attempt.
- **The dashboard shows a checkpoint waiting before anything has run,** with its question, the plan
  when there is one and no empty title, and shows recorded decisions from the start.
- **A stopped run no longer looks finished on the dashboard.** Stopped and skipped phases are counted
  apart ("2 of 4 phases · 2 stopped"). With scripts off, the page says what to do.
- **The browser checks can send what they found to be fixed.** Their checkpoint offers "Fix what the
  browser checks found", which fixes and checks the change again, beside "Run the browser checks
  again".
- **A requirement id with several letter groups, such as R-MED-1, is accepted by the plan check.**
- **Mockup pages and the dashboard no longer ask the browser for a missing icon.**
- **For drivers: interface 3.12.** A definition's `display` block may hold `option_outcomes` (a
  sentence per option of what the answer leads to, carried as each checkpoint option's `outcome`),
  `opening_checkpoints` (the headline and reason of a checkpoint asked before anything runs) and
  `subjects` (the document a checkpoint asks to approve). A gate checkpoint may carry
  `more_artifacts`, files the request's `context.artifacts` lists after the review list, such as the
  delivery scope at the product brief checkpoint. A checkpoint's `subject` that `subjects` picks
  by an output key with no kind of its own reads `kind: report`, so every subject's kind is one of
  `subject_kinds`. The driven one-line summary is the closing text alone. Keys added only.
- **A run started without a title is refused at its first write.** The engine says to send the task's
  title and description, and writes nothing, instead of starting a run a driver cannot list.
- **An open product choice is asked before anything recommends approval.** A checkpoint offers each
  way, "Ask me first" and "Go on without choosing"; your answer goes into the document, then the
  checkpoint asks for approval.
- **A choice you answered inside a step is not asked again at the checkpoint.** It counts when the
  step asked it under the choice's name, in its words, or when your answer names one of its ways; the
  checkpoint then recommends as the step did, and a document that still marks it gets one warning.
- **Every checkpoint with a document tells a driver its opening and what it leaves out,** the gap
  analysis and the other analysis checkpoints included.
- **A choice you leave open stays visible.** It is recorded as left open, is not asked again at later
  checkpoints, and a later step that needs it asks you.
- **Design rules nobody asked you about are no longer adopted by approving the brief.** Each one is
  asked.
- **An answer that changes finished work suggests redoing it.** The checkpoint recommends its revise
  with your answer ready as the note.
- **Documents open with what you get.** The first sentence is plain and makes sense alone, and a
  "Left out:" line says what is not covered.
- **A document that opens with code names is mended once.** The run prints one warning, asks for one
  correction and goes on. Your own workflow can ask for the same check with `document_kinds`.
- **An explainer shows the question it answers**, and each of its figures can be read alone.
- **The research and brief checkpoints say which document you approve.**
- **Suggested notes are never cut.**
- **For drivers: interface 3.9.** A gate request may carry `opening`, `first_risk`, `left_out` and
  `choices`, and is answered with `option: choices` and `picks` or `ask_first`; `picks` may also come
  beside another option, and the write takes them apart. A summary risk may carry `ways`, `choice`,
  `answer` and `left_open`; a checkpoint may carry `picks`; a gate's entry may carry `asked_again`;
  the subject kinds add `report`, read ahead of `brief`; a definition may hold `document_kinds`;
  `gate-brief` and `gate-request` take `--choices`, `resume-check` adds `choices_owed`, and the names
  `state-choice-unknown`, `state-choices-answer-in-patch` and `document-opening` are new. No key
  changes its shape.
- **For drivers: interface 3.10.** A new verb, `gate-answer` (`--state`, `--node`, `--answer-file` or
  the answer on stdin), records a person's answer to a suspended gate, so a driven resume no longer
  edits the request file and the state by hand; this edition carries no gate module, so it refuses
  `gate-answer-unavailable` and writes nothing. A step's summary may carry `outcome_title`, a plain
  name of the run's outcome on one line of at most 80 characters, written once by the step that
  first shapes the request. A close-out marked `on: always` runs after a dispatched step failed, as
  it already did after a failed sub-run. Keys added only.
- **After a clickable round, the question and the gallery agree on what changed.** A screen that only
  took the clickable page's styling is no longer marked "Changed", and the question names each
  screen that does differ from the version it was made from.
- **Every drawn direction says how many screens it has.** The recommended row of the direction
  question now has its count, and a long description no longer pushes the count out of a row.
- **Questions no longer count the pictures taken and copied.** Nothing is said when every mockup
  screen has its picture; when some have none, a risk says how many, why and how to take them.
- **A direction's gallery card describes the direction.** The card shows the direction's own line, on
  a clickable version too, never a note on what the drawing assumed, and its title is shown whole.
- **The recommended answer to a design rule shows its pro and con.** It reads like the other answers,
  then says why it is recommended.
- **The brief and the design decisions have real page titles.** A page whose document opens on its
  summary is titled by its name, such as "Product brief", instead of "TL;DR".
- **The product explainer links the clickable page.** When the chosen direction can be clicked
  through, the explainer names that page and links it.
- **For drivers: interface 3.7.** An option of a mockup version's `areas` may carry `line`, the one
  line saying what it is.
- **A driven gate says how to end the turn.** Once a run suspends at a gate, the engine's last two
  lines are an instruction to end the turn now and the exact line to end it on,
  `GATE-PENDING: <node>`, so there is nothing to look up.
- **A requirement the browser checks find unmet no longer reads as met.** The browser checks now
  record what they found for each requirement they exercised, and the run's one list of requirement
  results follows: the requirement turns open, names the step that found it, and is met again once
  that step passes it. For drivers: interface 3.7 adds `step` on an entry of `requirement_results`
  and `requirements_checked` on a later step's summary. `met` and `open` mean what they did, but the
  list now holds the latest result, so it can change after the verification has closed, and an open
  entry may name a `step` with no `finding`.
- **Every recorded requirement says which part of the specification it belongs to.** A requirement
  or story the reviewer lists without its heading now takes it from the specification, so the
  results can always be shown grouped.
- **What an open note on a met requirement means is written down.** A finding names the
  requirements it bears on, not those it leaves open, so a note may stand on a requirement that is
  met. Only the requirement's own entry says what leaves it open. For drivers: the interface file
  says so in `refs_note`, beside the requirement results.
- **An answer you give inside a step is recorded once.** A run could write the same answer twice,
  the first time under names nothing reads. Such a write is now refused with the names to use, and a
  run that already holds both copies keeps the right one the next time its answers are written.
- **Every answer you give is recorded with its time.** A checkpoint's final answer and the answers
  inside a step now carry when they were given, as an answer that sent the run back already did. An
  answer written again keeps its first time, and an answer a driver brings keeps the driver's.
- **A run starts without reading its workflow's files first.** Starting a run told the session to
  look in the workflow's text for values to record up front, which no run needs; that step is
  gone, and a research run records its question and type in its first step.
- **Closing a run with nothing held for approval is no longer an error.** The closing checkpoint's
  brief prints one line saying nothing is held and the run closes as usual, and the step carries on.
- **The safety guard on subagents no longer blocks text that only mentions a guarded command.**
  A heredoc's body, a search pattern or a commit message that names `git reset --hard` or `rm -rf`
  passes; the command itself is still blocked however it is run, through `bash -c`, a chain, a
  pipe into `xargs`, `find -exec` or a command substitution.
- **A step shows which context it records, and in what form.** The write a step closes with now lists
  each context key it records, in its place and with its shape, so a session no longer looks them
  up; your own workflow can list its keys under a step's `context` in `brief:`. For drivers:
  interface 3.8 adds `grammar.brief_keys` and `state.context_keys`, and no key changes its shape.
- **A development run no longer redraws your mockup reference pages at its end.** When the change
  leaves some out of date, the closing message names them in one line, and the next mockup that
  changes one of those screens draws its page again.
- **A change to logic alone no longer makes a mockup reference page out of date.** A page records
  only the files whose markup, copy or style it shows; a pack you already have picks this up page
  by page, as each is next drawn.
- **A wrongly written tokens file no longer redraws all your mockup reference pages.** When the tokens
  and app shell are drawn again to see whether they changed, a record of them that cannot be read
  is now sent back for correction instead of counting as a change, and a pack that holds no earlier
  record takes the new one and goes on.
- **A change to your theme file redraws the reference pages only when a value really changed.** The
  token values and the app shell are now compared apart, each only when its own files changed, so
  adding an animation to a Tailwind config no longer redraws every page. A pack you already have is
  not redrawn for this: its next check records both, and says so when it had nothing to compare.
- **A mockup turn redraws the reference pages of the screens it changes, and no others.** Pages that
  only share a changed component with one of them are marked out of date instead, and drawn when a
  mockup changes them or when you run `/maister:mockup-studio --ground`.
- **`/maister:mockup-studio --ground --yes` no longer redraws every page when your tokens or app shell
  changed.** It draws the pages whose own files changed, marks the others out of date and says how
  many. Every page is redrawn only when you choose it, or with `--all`.
- **For drivers: interface 3.8.** The grounding pack's `frame` gains `values_hash` and `shell_hash`,
  a reference may carry `stale_sources`, and `last_build` may carry `frame_compared`, the parts of
  the frame that were compared; `frame: same` with that list empty means there was nothing to
  compare with. `ground-status` adds the reason `page-stale` and prints `stale_sources`. Packs
  sealed before still read.
- **Finding ids have a stated length limit.** The spec auditor and the verifier keep each finding's
  id within the characters its question id leaves, and a list with an id too long is refused naming
  the id, its length and the limit.
- **The terminal display draws a run that lives in another folder.** On Claude Code the start card,
  the band and the checkpoint panel now appear when the run is in another worktree or repository than
  the session, and when the session started in a subfolder. The session's display files are kept under
  the nearest folder that holds a `.maister`, at or above the session's own; with none there, nothing
  is drawn, as before.
- **A session reads the rules for resuming a waiting gate once.** On Claude Code `resume-check`
  prints that section whole the first time a session asks while a gate is pending, and one line
  pointing at that print after, in place of some 14,000 characters on every call. A session that
  answers several gates no longer carries a copy per answer. The section is printed whole again
  after a compaction, and the line names the call that prints it on demand. This record and the
  conventions record sit under the folder the session runs from, which the compaction clears, so a
  session started at a workspace root or outside a worktree is printed both whole again too.
- **The freeze shows the exact run path.** A run frozen outside its dated folder is refused with
  the `--state` path to use, today's date filled in, and the workflow guide spells that path out.
- **A run's commit no longer carries an unfinished copy of the run.** A run is now recorded finished
  before any commit is made or offered, so a later checkout does not show it as still going. For
  drivers: in a dispatched run the state reads finished before the close-out is published, and the
  commit, the close-out and the closing marker come in one turn; a finished state alone does not
  mean the close-out was sent.
- **Closing a run warns about a commit made too early.** When the last commit holds the run's state
  as unfinished, the close names the file to commit again.
- **A driver decides whether a run's files are committed.** When a driver tells the run not to commit
  its state file or its task folder, the run leaves them out of every commit; a run in the terminal
  closes as before.
- **For drivers: a close-out summary may hold quotation marks.** The shared library's new
  `messageField` writes a message's summary, reason, detail or note with its quotes and brackets and
  reads it back exactly as written; a driver that publishes through it no longer has to ask for a
  reworded summary.
- **`/maister:update-branch` keeps an unfinished run's state out of the merge commit** when it picks
  up a merge already in progress in which that file was staged.

- **Printing a section of the plugin's rules fails less.** Every call the plugin shows quotes
  `--at` in single quotes, and no heading the plugin cites holds a backtick or an apostrophe, so
  the shell no longer runs part of a heading as a command or ends the argument early. Headings
  renamed to that end include gates.md's *The closing checkpoint held-approval* and *The gate-brief
  forms*, writing-state.md's *When run-complete refuses*, node-summaries.md's *In the words of the
  reader* and grammar.md's numbered sections; in-node-questions.md gains *How a question is asked*,
  *A fact is what no answer would change* and *Stories and pages*. A file the plugin does not have
  is refused with the plugin's files of the same name and those holding the heading asked; a
  heading the file does not have is refused with each heading's size and the other files that
  hold it.
- **A run can require, skip, hand in or configure a workflow's stages.** A workflow definition or
  an overlay may declare `stages:`, each naming the nodes it covers and the node that decides it,
  with an optional default, a preset picked by a string input's value, and the stages it excludes.
  A run sends its choices under `orchestrator.options.stages` (`required`, `skip`, or `provided`
  with the artifact's path); the freeze refuses a map that does not fit the declarations and
  records each stage's value and where it came from under `workflow.stages`. A stage's `with:`
  reaches its sub-run as inputs, and a stage the engine decides is read by a guard as
  `${stages.<name>.on}`. For drivers: interface 3.6 adds the stage keys under `grammar`, each
  workflow's `stages` under `workflow_declarations`, `stages` in the workflow block's keys and the
  `state-freeze-stage*` refusals of `write-state`.
- **Verification records a result for each requirement.** Each requirement and story of the
  specification, and each done-when line of the task, is recorded as met or open, an open one with
  the finding that leaves it open, and moves to met under the same id once that finding is fixed.
  For drivers: interface 3.5 adds `requirement_results` on the verification step's summary.
- **Product design: choose a whole direction once, where it is drawn.** Instead of one question
  per decision area, the run draws the open directions whole, each a group of screens with a title
  and one line, and asks once: "Which direction should the brief build on?" The recommended
  direction comes first with its reason. **Show me other directions** draws two or three new ones
  that join the same list; **Make <title> clickable** draws a page you can click through, offered
  for a direction that moves and on request for any; words that name a screen go to the next
  drawing, and words that name none are kept as a remark. The rules no picture shows are then
  asked one card each, and the final screens build on the chosen direction, redrawing only what a
  decided change touches. At the start, `--first-look` (or a question at the scope checkpoint)
  sets how wide the first look is: let it decide, two or three directions, or explore widely. The
  scope checkpoint passes by itself under a driver when nothing is open; in a terminal only when
  `workflows.product-design.auto_continue` lists it. Quick-design's drawn options gain the same
  "show me other options", clickable and comment lines. For drivers: interface 3.4 adds the
  request's `directions` block, the answer's `mark` block (version, direction, pins and
  remarks) and the mockup studio's `clickable` input.
- **A remark at the direction question is seen to be kept.** Words that name no direction or
  screen are kept as a remark, and the question asked again now says so, quoting a short remark.
- **A checkpoint is headed by what it decides.** The question and the panel above it now carry the
  checkpoint's own title, such as "Approve specification", where they named the step before it.
- **"Investigate first" asks what to check only when you choose it.** On Copilot, the question for a
  decision no longer carries a second, empty field to pass over.
- **Runs no longer stop at their first step on newer Copilot CLI versions.** On Copilot, a run now hands
  its state to the engine in a file instead of inside the shell command, which Copilot could refuse.
- **A new run starts only in a folder named by its date.** A workflow run frozen in
  `.maister/tasks/<type>/<name>/` whose name does not open with `YYYY-MM-DD-` is refused
  (`state-run-folder-undated`) before anything is written, and the refusal names the dated folder
  to use, such as `.maister/tasks/small-change/2026-12-14-small-change/`. Until now it was only a
  warning, and a run that went on there was one a driver never found. Runs already started in an
  undated folder resume as before.
- **A change to your design tokens or app shell no longer redraws every mockup reference page
  by itself.** The tokens and shell are drawn again first and compared with what the grounding
  pack recorded; only when their values really differ are all reference pages drawn again, and
  otherwise only the pages whose own files changed. A component your pages use (a chip, a menu, a
  toast) is a source of those pages, never of the frame, so a change to it redraws only the pages
  that use it. A mockup turn draws the frame and its own pages only, and leaves the others marked
  stale for a later `--ground`. `--ground` names the pages and drawing agents a full rebuild would
  take before it starts, and asks first: every page if the frame differs, or only the stale pages.
  A pack built before keeps working; its first frame check counts the frame as changed, and its
  frame sources are recorded under the new rule from then on. For drivers: the plan
  `ground-status` prints gains `frame_check`, `narrow` and `if_frame_differs`, a page may be
  redrawn for the reason `frame`, `grounding.json` may record `frame` and a reference's
  `frame_stale`, and `last_build` may record `frame` and `left_stale`.
- **For drivers: a change to a whole question set.** A question set's answer block may carry
  `rework: {note}` beside or in place of the picked option, and a gate request carries an optional
  `rework: {kind}` (`questions`, `decision-areas` or `findings`) when its step takes a change.
  The state writer refuses a change its request did not offer (`state-rework-not-offered`), and
  `gate-brief` and `gate-request` refuse a follow-up set that asks again a question already
  answered which the step did not list as reopened by the change (`gate-brief-not-reopened`).
- **A way back at five more checkpoints.** The gates after migration execution, migration
  verification, issue resolution, the performance implementation and the performance verification
  now offer a revise option beside continue and stop: it re-runs the step with your note, which
  asks again only what the note reopened or added. Runs started before the upgrade keep the
  graph they were frozen with.
- **Maister on Codex.** A build for the Codex CLI, `maister`, with the same workflows, agents and
  engine. Add the marketplace with `codex plugin marketplace add SkillPanel/maister --ref
  dist/stable` (or `--ref dist/beta`), install with `codex plugin add maister@maister-plugins`,
  trust the plugin's hooks when Codex asks, and type each command as a skill, `$maister:<name>`.
  `$maister:init` offers to turn on Codex's question picker for the project; without it, questions
  are answered as typed text. See
  [Maister on Codex](https://github.com/SkillPanel/maister/blob/master/docs/codex.md).
- **Maister on the Antigravity CLI.** A build for the Antigravity CLI, `maister`, with the same
  workflows, agents and engine, tried on CLI 1.5.25. Install from the build branch with
  `agy plugin install https://github.com/SkillPanel/maister/tree/dist/stable/agy` (or
  `dist/beta/agy`); commands are typed `/maister:<name>`, and the CLI's own picker asks the
  questions. See
  [Maister on the Antigravity CLI](https://github.com/SkillPanel/maister/blob/master/docs/agy.md).
- **`/maister:mockup-studio --ground` refreshes only what changed.** It draws again the reference
  pages whose source files changed and adds missing ones, instead of rebuilding the whole pack.
  `--screens=<names>` limits it to those screens and `--all` draws everything again. Before a full
  rebuild of a pack you already have it asks once; `--yes` skips the question, so a driver that runs
  the command passes it. At most four drawing agents work at once, and `grounding.json` records under
  `last_build` what was drawn and why.
- **A run's commit message carries no attribution line.** A finished run whose
  `commit-message.txt` ends with a `Co-Authored-By`, "Generated with" or session-link line does not
  close until the line is gone, unless your project's own instructions ask for one. A line your
  task gives word for word stays.
- **A new route no longer redraws the whole grounding pack.** A pack built from now on leaves out a
  router or entry file that only picks the screen. A pack that already recorded one as part of the
  app shell asks for one more full rebuild when that file next changes, and leaves it out from then
  on; `/maister:mockup-studio --ground --all` does it sooner.
- **Task groups and fixes work in your project's own tree.** A run no longer sends one to a separate
  git worktree, which cost a second attempt and left the worktree and its branch behind.
- **The full-rebuild question is worked out afresh each time.** Asked twice in one session, it gives
  the reasons and the counts of the pack as it is now.
- **`last_build` names the changed files.** Each page under `redrawn` in `grounding.json` lists, in
  `sources`, the files of its own that changed. 3.2.0-beta.9 and older cannot read a pack that has
  them and ask to rebuild it, so update Maister on every machine that shares the pack.
- **A checkpoint your config continues is asked when the step left something for you.** An
  `auto_continue` entry in `.maister/config.yml` no longer continues a checkpoint whose step left
  the choice to you, left a risk open or took an answer by default with nobody there to ask: it is
  asked as usual, with one line saying why.
- **Development takes its implementation approval by itself when the implementation ended clean.**
  Every plan step done, none skipped, no risk left open, no answer taken by default and nothing
  left for you to decide: the run goes on to the next question without asking, and the dashboard
  shows the approval with the line "Implementation approved: it ended clean" and a *Workflow
  default* tag. Anything else asks it as before, with one line saying why. To be asked every time,
  add `ask: [implementation-approval]` under `workflows.development` in `.maister/config.yml`.
  A project whose rules leave the full test suite to its CI can end clean too: the run owed to CI
  is listed as a follow-up, not as a risk left open.
- **You are told when an approval is taken without asking.** When the workflow or your project's
  config takes a checkpoint for you, the session now writes the line saying so, such as
  "Implementation approved: it ended clean, so you were not asked.", before it goes on. The line
  saying why such a checkpoint is asked after all, and the one saying a step is running, are shown
  the same way.
- **An approval taken without asking says where to look.** The same line ends with "Review:" and the
  files the question would have named: for development's implementation, the work log and the test
  suite results. Known issue: Claude Code may show the session's message shortened, without the
  files. They are in the task folder's `implementation/` folder, and on the dashboard.
- **For drivers: interface 3.2.** A definition may declare `auto_continue`, the gates it continues
  by itself on a clean end, listed per built-in under `workflow_declarations`; development lists
  `implementation-approval`. Such a gate is recorded `by: workflow`, with its reason as the gate's
  headline, under every driver, and no gate request is written for it; when the end is not clean
  the gate is requested as before. A run's `orchestrator.options.workflow_config` carries
  `by_default`, the gates of its `auto_continue` that came from the definition.
- **The question after the implementation shows what landed.** The user-guide question that
  follows the implementation says what landed, and lists the work log and the test suite results
  beside it, since the implementation approval before it may no longer be asked.
- **The two test suite results files tell apart.** The results of the implementation's suite run are
  headed "Implementation test suite results" and those of verification "Verification test suite
  results", so a list of the run's documents no longer shows two entries named alike.
- **For drivers: a driven answer replaces the request's `answer: null` line.** The gate reference
  now says the answer block copied into `gates/<node>.request.yml` goes in place of that line, so
  the file holds one `answer` key that any YAML reader accepts.
- **A stale `answer: null` no longer holds a gate open.** A request reads as waiting only while its
  `answer` holds no value, so one that holds the answer next to a leftover `answer: null` line reads
  answered, and the gate index no longer lists it as pending.
- **A refused commit message that a commit already used.** When the message ends with an attribution
  line and a commit already carries it, the run no longer commits again: it clears the file, closes,
  and tells you which commit carries the lines, so changing that commit stays your call.
- **A held dispatch's question no longer passes on the worker's push advice.** When a dispatched
  step closes out partial, the question names the held branch or pull request and carries no
  command to run, such as a push the worker suggested; publishing stays with the driver.
- **The destructive-command guard denies when it fails itself.** An error inside the guard now
  blocks the subagent's command on every CLI instead of letting it run. On the Antigravity CLI a
  command still runs unchecked when Node is missing or the guard runs out of time, since that CLI
  lets a call through when a hook cannot run; the guard has 30 seconds there now.
- **The guard reads typed input on the Antigravity CLI.** A subagent can no longer get a blocked
  command past the guard by typing it into a command that is already running.
- **Hyphenated requirement ids.** A specification's requirement ids and a plan's Serves lines may
  put a hyphen between the letters and the number, such as `FR-1` or `NFR-2.1`. The plan's shape
  check accepts them, a `Requirement FR-1` section opens under its row on the specification's
  page, and the plan's page links them into it. A hyphen with no letters before it, such as `-1`,
  is still refused.
- **A fix loop asks you again instead of reusing your earlier answer.** When a fix you chose in
  verification made no progress, the next stop sent the same fix again without asking, because it
  read your earlier answer as this stop's. Now each answer counts only for the stop it was given
  at, so the next stop asks you, also in a step run again from its gate; the same holds for the
  implementation's questions about a failed group. Runs already on disk read the same way.
- **A driven gate answer copied as the answer file's block is recorded.** When a session records
  a driver's gate answer by copying the answer file's `answer` block onto the gate's summary, the
  state writer now turns it into the gate's decision, its note kept for the revise that follows,
  so a revise is no longer lost and the run no longer stops at the gate. A block that is not a
  gate's answer is refused (`state-gate-answer-invalid`), naming the flat form. On resume, a run
  whose gate holds such an answer unrecorded is reported (`unfolded_answer`), with the write that
  records it, before it moves on.
- **A driver's answer keeps its own time, person and route.** A gate answer recorded on resume, and
  the revise that follows it, now take who answered, when and how it arrived from the driver's
  answer, instead of the moment the session recorded it.
- **A scratch file is never staged.** Each directory `scratch-dir` makes holds a `.gitignore` of
  its own that ignores everything in it, so a draft written there stays out of `git add -A` even
  when your `.maister/scratch/.gitignore` holds other lines.
- **A browser re-run says when changes were not measured.** When you send only the browser checks
  back in a run whose last checks ended on an earlier version, the engine has no record of the code
  they ran on. Its list of scenarios now says that changes since those checks were not measured, and
  the run's summary passes that on instead of reading as if no file had changed. Which scenarios run
  again is as before; ask for all of them in your note when you want them all.
- **The docs show how to put your own build step in place of development's.** Disabling
  `implementation` alone is refused, because its checkpoint and three later steps still name it. The
  extending guide now has an overlay to copy that disables both and points the three at your step.
- **A verify step without its role now says its requirement results were not kept.** A step of your
  own that merges review findings but declares no `role: verify` lost them without a word. The merge
  now prints every warning of the state write it makes: this one, and a dashboard file that could not
  be written.
- **A checklist at the end of a plan no longer counts as steps of its last group.** A group now ends
  at the next `## ` heading as well as the next `### ` one, so the boxes of a closing section, such as
  a standards checklist, no longer keep the last group unfinished, are not ticked with it, and do not
  stop a checkpoint from continuing by itself. A `## ` line inside a code block ends nothing.
- **A checkbox written between two plan groups keeps the plan open.** One in a `## ` section of prose
  between two groups belongs to neither, so finishing a group does not tick it, and the checkpoint
  after implementation asks while it is open.
- **A change finished after you approved it is reported once.** You approved a specification with a line of
  your change "partly done — edited at implementation", and nothing later said it was done. A step after that
  checkpoint is now shown the line and may reply to it. The next checkpoint then says "now done" with what is
  different, below its own open risks. A line still not finished is said at the checkpoint after the build, or
  at the next one where nothing is built any more: how far it got, or that it was left unfinished and no later
  step has said it is done. Each line is said at one checkpoint only, and only the last change you asked for
  at a checkpoint is followed. At a crowded one these lines make room first, and More details holds them. In
  the terminal, a run with no checkpoint left hands such lines to its closing message. That a step replies,
  and that the closing message carries the line, rests on the session following the instruction; it is
  reminded once when nobody replied. A line of your change is also quoted without its closing full stop and
  the bullet you typed, where "- - … itself.: done" stood.
- **A step's brief can be read without touching the run.** `node-brief` starts the step it describes, so a script that
  only wanted to look changed the run. With `--read-only` it prints the brief and writes nothing, and so does
  `gate-brief` in the forms that do not ask. This is for anyone looking into a run, or a script; a run itself works
  as before.
- **For drivers: interface 4.3.** A gate's checkpoint and request may carry `asked_earlier`: the lines of a
  change approved at an earlier checkpoint while not done, each with the result approved (`before`) and the
  one reached since, or none when no later step reported at least as much. A driver has to show these lines
  itself: once a person has answered that checkpoint, the lines count as said and no later one repeats them.
  `node-brief` and `gate-brief` take `--read-only`. Keys and flags added only.
- **A checkpoint says when a line of your change was called done before its step ran again, and why a later
  step could not do it.** You approved a line "partly done", the build finished it, and you sent the build back
  for something else. The next checkpoint then claimed that no later step had said it was done. It now reads "was
  left partly done. A later step called it done before it ran again, and nothing newer is on record", with what
  that step said; a reply of "partly" or "not done" from before is told by its own words. Where a later step
  answers "not done" to a line that stands as partly done, the result stays and that step's reason stands beside
  it. A line already done never goes back: such a reply is left out, and the step is told to raise an open risk
  if the line no longer holds. The closing message uses the same words. At a crowded checkpoint they give way
  first. The step that runs again is shown its earlier reply; that it replies anew rests on the session.
- **For drivers: interface 4.4.** An item of `asked` and `asked_earlier` may carry `also`, another reply on
  record: its `result`, its `reason`, and `run_again` when a step gave it before it ran again and has said
  nothing newer. Without `run_again` a later step reported less than what stands. It is never the line's
  result, so a line is not to be shown as done because of it. Keys added only.
- **A page counts only what is there.** "None." under Open Questions / Risks or Key Decisions counted as one
  open question or one decision. An entry that only says there is none, alone or with an explanation after it, is
  no longer counted; one that names something, such as "None of the findings below blocks merge", still is. The
  specification's left-out items and the accepted trade-offs follow the same rule. One of a kind reads "1 section"
  or "1 open question or risk", on the plan and design decision pages too.
- **An answer that finishes a line of your change can say so.** A line left "partly done" because it waited for
  an open choice stayed listed that way above your answer to that choice. Nothing in the record ties the two, so
  the engine never calls the line done by itself. When you answer the last open choice of a checkpoint, the write
  now names each line still short of done and how to reply to it again before the next question is asked. Whether
  the answers finished the line is the session's to judge, so this rests on it; when it sends nothing the run
  goes on and the line reads as before.
- **Steps are told how long a checkpoint's texts may be.** The reason for a recommendation is one full sentence
  of at most 120 characters, which a picker that shows labels alone cuts at. A story you confirm keeps to 120
  characters of its own words, and a note suggested for a change to 280. This is guidance the session has to
  follow: a longer text is neither refused nor warned about.
- **For drivers only: the end of a run returns the lines it left open.** Nothing changes in the terminal, whose
  closing message has them already. A run a driver answers could end without anyone hearing of a line approved
  unfinished. `run-complete` now takes `--json` and prints one line of JSON directly above the marker, which
  stays last. For a completed run that no other run started it holds `asked_earlier`, each line as a request
  carries it with a `sentence` to show, and an empty list when nothing is open. For a run that was refused,
  failed or stopped, or that another run started, it holds the marker alone. The verb writes nothing, so a driver
  can run it itself, also on a run that ended before, with the flags the session passed: in a dispatched run
  `--outbox` and `--dispatch-id`, without which the close is refused.
- **A later step's "not done" on a finished line of your change is shown.** One step called your line done, a later
  one said "not done", and the checkpoint read "done" with no sign of it. The line still reads as done, and the later
  step's own words now stand beside it: "done — It is shorter. A later step said not done — The page is locked." The
  closing message says both too. A later "partly" or "not done" that gives no reason is left out, since it may name the
  wrong line, and the session is told to send it with one. Once you approved a checkpoint that showed the line as
  done, no later one lists it again; the session is then told to raise an open risk, which rests on it. At a crowded
  checkpoint these words give way first.
- **What a step says now goes before what another said before it ran again.** Where two later steps spoke to a line of
  your change, an old "called it done before it ran again" could hide the other step's current "not done". The current
  one is now shown. The words about an old reply speak of that step alone, "and has said nothing newer since", where
  they claimed that nothing newer was on record. A line that waited for your answers is also brought up to date by the
  last step that spoke to it, so that step's older "partly" doesn't stay beside the new "done".
- **For drivers: `also` may stand on a line whose `result` is `done`.** The line stays done, and `also` is a later
  step's own statement, `partly` or `not_done`, always with its reason. Where `also` stands, do not add that no later
  step called the line done: one may have before it ran again. No key changes, and the interface stays 4.4.
- **A finished line's reason can be brought up to date after you answer.** A line of your change stood as "done — the
  spec sets out both ways and chooses neither, so you are asked", right above the answer you had just given. The write
  that answers the last open choice of a checkpoint now also names such a done line, when the step that called it done
  had raised one of the choices you answered there. It can then send a new reason, which takes the old one's place.
  Whether the old reason is out of date is the session's to judge, so this rests on it; when it sends nothing the line
  reads as before. A step's other done lines with a reason are named with it, as the record cannot tell them apart.
  A done line with a later step's "not done" beside it is named whoever raised the choice, and it is that later step
  that is asked to reply again, so that an objection your answer settled can go.
- **A page counts a few more wordings of "None" right.** "None. The retry limit is still open." names an open point
  and is now counted; "None at this time." and "There are none." only say that there is none and no longer are. An
  explanation that names no open point stays uncounted. An open point is recognised by a short list of phrases, such as
  "is still open", "is not yet decided" and "has to be agreed"; one worded another way after "None." is still not counted.
- **An open choice says which way the step leans, and why.** A checkpoint asked "How many times can one loan be
  renewed?" with its ways and nothing on which one the step would take. The question now has one line more: "Leaning:
  Once, because a loan then ends within 42 days.", or "No leaning: no file says how late a text may arrive." when the
  step lacks something to lean to one. It is never an answer: nothing is recommended, preselected or recorded from it,
  and the ways keep their order. The steps are asked to write it as the last part of the choice's line in the document,
  `| Leaning: <way> — <why>` or `| No leaning: <what is missing to lean to one>`, so this rests on the step; without it
  the choice is asked as before. A way may be named by its words before its own colon, comma or bracket when they fit
  one way only. A leaning that names none of the ways, gives no reason or is worded another way is left out with a
  warning that says what to write; it is not offered as a way, and where a line has too few ways without it, a
  part that may be either stays a way with a warning. A step that runs again and changes its mind shows the new leaning. On a crowded question the
  reason goes before a line of your change that is not done, and the leaning then says it is under More details. In a
  product design that asks nothing on the way, the recommended way is no longer put first with its reason in its own
  text.
- **For drivers: interface 4.5.** An open choice may carry `leaning`, in a request's `choices`, in the checkpoint's
  `risks.open` and in the run's record: `{way, reason}` with the id of one of its ways, or `{missing}`. It is never an
  answer and never a form default. Keys added only.
- **A folder up for review says what it holds.** Under More details a folder read "128 files" and nothing more. It now
  reads "Mockups, 128 files": the name the workflow declares that folder, or the one above it, under, else the folder's
  own name. A label the step gave the folder is shown as given, also when the folder's files are too many to list one by
  one, where it was lost before. A program that answers checkpoints reads the same text as the file's `label`.
- **A plan's headline says what the plan does.** The checkpoint after planning could open with "Done: Three parts." The
  planning step is now asked to say what the plan will build, move or make faster, such as "The plan lets readers renew a
  loan once, at the desk or on their page", so that nothing reads as built already, and to keep the number of groups,
  steps and waves for the summary below it. That rests on the step.
- **A run whose git can't be read at the start mostly settles its start commit by itself.** Where a sandbox
  kept git from reading the repository, the run said nothing, and the check of the finished work then asked you to choose
  between commit ids, two of which could name the same commit. The run now warns the session at the start and tries again at
  each step. It fills the commit in only when the repository's own log of this checkout proves it; a merge, a rebase, a
  reset or a switch to another commit since the start leaves it open. A commit already recorded is never replaced, and the
  run's record says that it was filled in later and from what. When it stays open, the check compares with what is left:
  with one comparison it is used and nobody is asked, with two or three you are asked once, by what each takes in and its
  count of files, without ids. When only the work that is not committed yet could be compared, the check says that anything
  the run already committed was not checked. The warning at the start goes to the session, which may not pass it on to you.
  Repeating in the report what was compared rests on the session too. A project with no git stays as it was, and so does a run started before this.
- **The last approval names the choices you went past.** You could go on without choosing at several checkpoints and then
  approve the product brief with nothing on the page saying what was still open. The last approval of a run now lists
  each choice you went past and nothing has settled since, "Still open, because you went on without choosing (3):", with a
  count that is right at that moment. It lists at most three and says how many more there are; on a crowded question one
  line gives the count. More details, or the file it names, holds them all with their ways. This holds in every workflow, at each checkpoint
  the run may end on. It asks nothing, and what is recommended does not change. The count a step wrote in its own first
  line stays the step's: the steps are now asked to leave it out, which rests on them.
- **For drivers: interface 4.6.** An open point in the checkpoint's `risks.open` may carry `left_open: true`: a choice the
  person went past, named in `choice` and never with `ways`. Nothing waits on it. Added only.
- **A choice that could not be asked is shown at the checkpoint.** A step that marked a choice in its document with one
  option, or none, got a warning, and you saw nothing. The checkpoint that closes the step now says "Not asked: How long
  is a held book kept? Only one option was given: 7 days." You can object by asking for a change. It is never a button and
  never recorded as an answer, and the line is gone once the document is corrected or the choice is settled or asked. When
  the step also listed the question as a risk, only the risk is shown. A crowded question gives the count alone, or in
  a full one leaves it to More details, before a risk goes. A line corrected after its step ended is asked only when the
  session also sends the choice to the run, which rests on it. A program that answers checkpoints gets it as a plain open
  point, with no `left_open`, `choice` or `ways`.
- **An answer you give in a sub-run can settle the same choice in the run that started it.** A step left product choices
  open, a sub-run asked them, you answered, and the next approval asked the same ones again and recommended nothing. The
  steps of a sub-run that can ask now get the choices still open in the run that started it. When the sub-run
  completes, a choice is settled in the starting run only when you answered the same words with the same options and
  that was your last word on it. The next checkpoint asks only what is still open, and More details, the dashboard and
  later steps say it was answered in the sub-run. Anything else settles nothing: a question in other words, options
  that bring something else, an answer in your own words, or "I don't know yet". The choice is then asked again, and
  the write names what you said and counts it. Your answer must be exactly one of the options the starting run holds;
  the other options, and what each brings, are compared only where the sub-run wrote the choice down itself. That a
  sub-run asks in the same words rests on its session, and only a choice listed under a document's open questions is
  known to the run. Asking such a choice beside the step's own questions never takes away the option to ask for a
  change to the set. An answer the starting run already holds is never replaced, and a sub-run that failed or stopped
  hands over nothing. A run that took over its sub-run before this stays as it was. No built-in workflow has a step
  that runs a sub-run, so in a terminal you meet this in a project's own workflow.
- **For drivers: interface 4.7.** An answer recorded in the run's state may carry `answered_in`, `{run, node}`: the sub-run
  it was given in. A checkpoint's `picks` item may carry `answered_in`, the title of the step that ran the sub-run. That
  step's summary may carry `unmatched_answers`. A request's `choices` keeps its shape and lists only what is open. Added only.
- **The first checkpoint says when git could not be read at the start.** The warning went to the session alone, which
  mostly did not pass it on, so a question about what to compare with came out of nowhere. The first checkpoint you are
  asked now says "Git could not be read when this run started: the check of the finished work may not know where the
  changes begin, and may then ask you what to compare with." It asks nothing, and what is recommended does not change.
  Nothing is said once the run has filled the start commit in, or in a workflow that does not check finished work, such
  as research or a product design. A checkpoint that went on by itself does not count as asked, and one asked again
  after your change may say it again. A crowded question shortens the line, or in a full one leaves it to More details,
  before a risk goes. A program that answers checkpoints gets it as a plain open point.
- **A risk you saw and a choice you did not make are counted in their own words.** "1 open point you already went past"
  could stand right above "Still open, because you went on without choosing (3):", as if both counted the same. They now
  read "1 risk you already saw at an earlier checkpoint, under More details." and "3 choices still open, because you
  went on without choosing:". More details uses the same words.
- **A choice a document marks is asked wherever it stands.** A "Your choice: …" line under another heading than "Open
  Questions / Risks", or inside a longer item, was passed over without a word, so nobody was asked and an answer given in
  a sub-run settled nothing. The step's closing write now reads it anywhere in a document the workflow declares as
  `document`, except in a code block, a quotation or a table. Once answered, a line kept under a heading such as
  "Questions asked" is left alone. When the step also noted the point in other words, the run tells the session, which has
  to take the second one out. Noted without the document's quotation marks and with the same ways to go, it is the same
  choice and is listed once. A step that closed before the update is not read again.
- **The last answer is the last by the clock.** Times were compared as text, so an answer taken back at 08:45-02:00 lost
  against one given at 09:30Z. They are now compared as moments. A time that cannot be read counts as earlier than any
  that can.
- **The checkpoint after the check says first what must be settled.** Its open risks stood in the order they were
  written, so the one that mattered could be the sixth. A step may now say what a point holds up, and the question lists
  "Settle first: …", then "Settle before the next step: …", then the points nobody judged. Points one fix settles take
  one line, "(2 more points have the same fix)". More details lists each point on its own, in the same order, and the
  dashboard marks them. A point you went past is listed again once the check says it is to be settled first, or before the next step. The engine keeps the order
  and leaves no point out: what a crowded question has no room for is counted, as before. Where one of those is to be
  settled first, the count says so, "Open risks: 4, 1 to settle first, under More details.", unless the question has no
  room left for the words. What a point holds up, and which points share a fix, rests on the check's judgement. What is
  recommended and what is asked stay the same, and a run whose steps say nothing of this reads as before. A step of your
  own workflow may say it too, by the same rules. The check hands it to the engine with its
  verdict, which is refused while it says nothing of an open issue, so it doesn't rest on the session copying it. A
  point the step left out is listed too, in the check's words, and the session is told, so that it can name the point on
  its own item where both say the same. When the step closes, a note says how many of its open points say what they
  hold up.
- **A point the check marked can't slip out of the question.** It stays open whatever the closing step calls it, unless you
  accepted it or a later step of the run settles it. A point counts as one you already saw only if an earlier question
  listed it in full, with this mark or a stronger one. Where points don't fit, the count says how many are to be settled
  first and how many before the next step, also while a choice of yours is asked first.
- **Only you accept a risk, and an unfinished check says so.** A critical issue counts as accepted only when the question
  you answered named it; otherwise it stays open. Where one answer was taken to cover other issues too, the next question
  names them and that answer, so you can object. When a check that left issues open ended without its verdict, the next
  question says so with what it had recorded, and recommends nothing.
- **A fix round also takes remarks that are safe to fix.** When the check fixes something anyway, its instructions
  now have it fix in the same round what it only noted, where that is safe to fix and in what the change itself
  wrote. Such remarks never start a round, a new check or a question. This rests on the check following them.
- **A finished change can be checked again with one command.** After a run ended you install the missing package or fix
  something by hand, and until now nothing told you what that settled. `/maister:second-check <task folder>` checks that
  run's change once more, in a short run of its own that ends in one checkpoint. It names the commit and the uncommitted
  files it looked at, names each file it read that changed since the first check, and lists each point that run
  left open as gone, still there or could not tell, beside what is new. A point counts as gone only with what was run or
  read to see it, and one without an answer as could not tell; whether it really is gone is the check's judgement. It
  reads the files the first check covered, those the open points name and every file not committed yet. It says how many
  other changed files it left out, and More details names the first twenty, since your own fix may be among them. The
  engine only reads the first run's folder. The check fixes nothing, and is told to change nothing in the project. While
  a critical point, or one to settle first, is open, it stands first and closing is not recommended. To have a point
  fixed, start `/maister:quick-dev` and name it. A run that has not ended, one that checked no code change, and a second
  check while another of the same run is open are refused in one sentence. When git no longer has what the first check
  saw, or cannot list the changed files, it says so instead of guessing. Files git ignores, such as installed packages,
  are not compared, and it says that too.
- **For drivers: interface 4.8.** An open point may carry `holds`, `why`, `settled_by` and `cause`, and its `point` may
  be `finding-<number>`, a finding of the run's check. A checkpoint's open points come in the order to read them, and the
  one-line context says "open (settle first)" or "open (before the next step)". The built-in `second-check` takes one
  input, `run`, the first run's task folder from the project root. The state carries `task.second_check`, and the checking
  step's summary and the checkpoint carry `second_check`, with the points and their answers. In such a run an open point
  may carry `first`, `found` and `shows`. A checkpoint may carry `check_notes`, lines about an unfinished check or issues
  listed as accepted, which also open the request's question. Added only; a run that uses none of this sends what it sent before.
- **An issue counts as accepted only when your question really named it.** An answer about "Finding 14" no longer accepts
  "Finding 1", nor a question with a longer title an issue whose title it only contains. Your latest answer about an
  issue stands: when you choose another option later, under the same question or one that names the issue, the issue is
  open again, also when you do so after the check ended. Accepting it once more keeps it accepted. What you type in
  your own words is left to the check to read, except for a critical issue, which stays open then.
- **A point a sub-run leaves open keeps its mark.** When a sub-run says that a point left for it is to be settled first,
  or before the next step, the question of the run that started it now opens the point with those words too.
- **A check says when git could not list the changed files.** The next question then has one line with git's reason: the
  check may have missed some files. When that checkpoint passes by itself, the line is printed there and the next
  question you are asked says it once more. The recommendation, and what makes a checkpoint ask, stay as they were.
  Where git could not start at all, as in the sandbox of some sessions, the line says that the check had no list of them.
- **Git is found again in a session's sandbox.** When the sandbox blocked one folder of your `PATH`, such as a version
  manager's, git counted as unavailable although it could run: the run recorded no start commit, and the check had no
  list of the changed files. The next folders of the `PATH` are now tried too.
- **"Fixed by the run" says what was wrong.** A line could start with a bare number, such as "1 → Restored the order",
  when the session recorded only the number of the issue. The line now has the issue's words.
- **The headline of an explainer page no longer prints over itself** when it runs to a second line.
- **A document a step had no reason to write is no longer listed as missing** when the run closes, such as the mockup
  coverage of a change without mockups: the step is now asked to note why it left it out.
- **Runs work inside a sandbox that hides how long the computer has been up**, as Codex's default one on macOS does.
  Every command that writes a run's state failed there with "A system error occurred: uv_uptime returned EPERM", unless you
  let it run outside the sandbox.
- **Fewer open points at a checkpoint.** Before its question, a step is now told to settle what it can itself, in two
  rounds at most, and to say why each remaining point is left: tried twice, needs your permission, is a choice, or can
  only be seen later. The question counts the points settled with a proof, and More details shows the proof in the step's
  words. This rests on the session following the instruction, and the engine does not check that a proof is true. A step
  may also mark what a point could do to somebody. The mark is recorded, and it does not hold the point on the list: when
  a later step says something else of it, or a step that runs again leaves it out, it can be gone from the question as
  before, and only the session is told. A marked point still open in a sub-run comes back to the run that started it.
  The status panel says how many risks earlier checkpoints left open, where it could say there were none.
- **A point you already answered is counted as answered only when the engine finds your answer in the run**: at the step
  named, given by you, still your latest, one of the options offered, and to a question that names the point. Otherwise
  the point is recorded as open. Words you type settle only a point left as your choice that the step says could harm
  nobody, once the step has acted on them. The step is told not to take a question back for an answer, which the engine
  cannot tell apart. Without your answer such a choice stays open, unless the step says why it was none.
- **The browser checks may fix a small fault themselves.** They are told to do so only in a file the run changed, and
  never for a fault about access, data, money or a promise. The project's tests for that file and the affected scenarios
  run again; when the tests cannot run, the point stays open. The question then counts the fixes no reviewer has read
  and, where the engine could compare the code with what the last review read, the files that differ.
- **For drivers: interface 4.9.** A `check_notes` entry of a step's summary may be of the kind `unlisted`, which a checkpoint
  carries as one more line. Added only.
- **A second check says what is still open, also at its close.** Its closing message could be only "The checkpoint is
  closed.", or tell an old point the wrong way round. The session is now handed each open point in the words of the
  checkpoint, what to settle first ahead; past five it counts the rest and names the report. That the message shows them
  rests on the session. The check could also say "It left no open points." of a run whose earlier steps had left some.
  How many of those it did not check now stands at the question, on the dashboard and in the closing lines. A point that
  a later step settled in other words is still in that number.
- **A risk you accepted is said as accepted.** The dashboard could still list it as open, or twice, and the closing
  message could leave it out. A risk now records the question you accepted it under, and the close hands it over as
  "accepted and left as it is". The open point of an earlier step is closed with it only when the step names that point;
  until then the dashboard still shows it as open, and so does the question when the words differ. One answer accepts one
  risk, or each one its question names, and a point marked as able to harm somebody only when the question named it. When
  you send the step back, or another step raises the risk in new words, the acceptance is over: the risk is open again
  and the session is told to ask you again. After a send-back the next question also names the risk itself, when the
  question you had answered named it, it is still open and you have given no answer since that could be about it. Where
  your choices are listed, such an answer is marked "(before the step was sent back)". Your answer after a send-back
  counts when its time is later or its question is in other words; where nothing tells it from the old one, the session
  is told to ask again under a new id. Runs finished before this version stay as they are.
- **What you type accepts a risk only when it says nothing else**, such as "accept", "accept it" or "accept the risk".
  "Accept the fix" or "accept, but only after the release" leaves the risk open, and the step is told to ask again with
  the option. An acceptance typed in a checkpoint's note now counts as yours, where its record could leave out who gave it.
- **Under a driver, only a person's answer accepts a risk.** One a coordinator gave for you does not, nor does one whose
  record does not say that a person gave it. In a run that moved to the terminal, who answered is read from the driver's
  own file; where that is not certain nobody is credited, and the session is told how to ask again. An answer you give
  later to the same question, in a new round or with a later time, is yours.
- **For drivers: interface 4.10.** A risk of a step's summary and a point of a checkpoint may carry `harm`, `left`,
  `proof`, `answered` and `no_choice`, and a settled point may carry `settled_by`. A checkpoint may carry
  `unreviewed_fixes`, with `count` and, where known, `files`. `harm` and `left` are words a reader may not know yet:
  later versions may add values. A `tradeoff` risk of a step's summary may carry `accepted`, the id of the question of
  that step whose answer accepted it. Added only; a run that uses none of this sends what it sent before.
- **The build's test pass is reused only for the files it ran on.** The check could leave the test suite out because the
  build had run it, although files changed afterwards. When a file git tracks or would add has changed since, or the
  project has no git, the check is now told to run the suite again, and a skip reported all the same counts as not run.
  With nothing changed the suite still runs once.
- **The dashboard counts what is open apart from what is only noted.** Trade-offs, follow-ups, items for a later step and
  accepted risks were all counted as open, so a finished run could read "13 open". Each kind now has its own count, as in
  "5 open · 5 trade-offs · 3 follow-ups · 4 resolved". The lines on the card are counted, so a point two steps wrote down
  counts twice.
- **A blocked command is named by the part that was refused.** The message showed the start of the whole command line,
  which could leave out what was blocked. What is blocked has not changed.
- **Summaries are told not to claim too much.** A specification's summary is told not to say that nothing is open beside
  an open risk, and the closing one to say "no open issues" only of the check's findings. This rests on the session.
- **Setup ends by suggesting a new session for the next piece of work**, which costs less than going on in the same one.
- **Reviews no longer lose a finding or list one twice.** Two reviewers' findings are joined only when place and words
  both say it is one fault, and each one's words stay in the entry; when that is not sure, both are listed. A new finding
  no longer takes the number of a different one that is still open. A fault whose risk you accepted can come back under a
  new number when the next review words it differently: you are asked again, and where the kind and the place are the
  same, its entry says what you accepted there. The three review commands now hand the reviewer the format of its
  findings file.

- **A second check also takes a finished run whose check recorded no result.** It was refused, as if nothing had been
  checked. The start and the checkpoint now say that nothing is known of what that first check said, or that it recorded
  only the issues it found.
- **A second check's closing message says what is open and what to do about it.** It also printed how each point had been
  checked, cut in the middle of a word. That stays under More details, and the check is told to put it in its report.
- **A point marked to settle no longer stands beside a recommended Continue without a word.** While one to "Settle first" is
  open, no way on is recommended, at the last approval and between design directions too, and the reason is given, unless a step advises going back or stopping. With one to
  "Settle before the next step", Continue says how many such points it leaves open.
- **For drivers: interface 4.11.** A second check's result may carry `no_first_result: true`, when the first run
  recorded no result of its check, and `first_issues`, how many issues it recorded all the same. A checkpoint that recommends no option says why in one word, `recommended.withheld`:
  `settle-first`, `suite`, `unfinished`, `choice`, `step`, `unlisted` or `rework`; more may come. Added only. An open
  point whose `holds` is `now` can now lead to such a checkpoint.

### Breaking changes

- **Product design's scope options `brief-with-screens` and `brief-with-spec` are gone.** A driver
  or a project config that answers `problem-approval` with either id answers `approve-problem`
  instead; a parent that wants the feature specification passes `specification: true`.
- **Development no longer publishes.** `--publish` is still accepted and only says it does nothing: a run commits nothing, and committing, pushing and opening a pull request are your own steps, which your CLI's permissions decide. The plan has one checkpoint again, and `--part=NAME` makes its question name the part.
- **Gate options no longer grant anything.** A `grants:` line on a gate option in your own workflow is ignored, with one warning: grants no longer do anything; publishing is up to your CLI's permissions.
- **For drivers: interface 3.0.** The checkpoint no longer carries `grants`. The gate request carries `ceiling` (`approve`, `advice` or `decide`) just before `triage` when the run has a ceiling. A driver that requires `checkpoint.grants` must stop requiring it, and records a publish itself; nothing in a run pushes.
- **For drivers: interface 4.0.** Nothing changes in the terminal: every checkpoint reads as before. A gate request no
  longer carries `opening`, `first_risk` and `left_out`, which 3.9 added, and the interface file no longer lists them. A
  program that reads them builds them itself: the first sentence and the `Left out:` line of the document under
  approval, and the first listed risk that is no choice. A request file that holds the three is still answered as
  usual. The shared library no longer has `messageField`, so a program that imports it spells a message's text itself.
  `choices` with its `explanation`, and the files after the review list, are unchanged.
- **Your own workflow can build a plan at any path.** The implementation step reads the plan its
  `plan` input names, ticks its checkboxes there and shows its progress, and the verification
  reviews that file. Without the input the plan is `implementation/implementation-plan.md`, as before.
- **A step of your own can be the build or the verify step.** `role: implement` or `role: verify` on a
  step in your own workflow keeps the plan's groups and progress, or the requirement results, on it,
  whatever the step runs. Without the key only the two built-in skills are recognised, as before.
- **The full test suite no longer runs twice in a row.** When a verify step that is certain to run it
  comes straight after the implementation, the implementation leaves its closing run out and says so in the work
  log. A checkpoint, a condition or another step between the two keeps the run, so the built-in
  workflows run it as before.
- **For drivers: interface 3.14.** The state may record `orchestrator.options.plan_path`, and
  `runner-step` for an implementation step may print `plan` and `closing_suite`. `wave-start`,
  `group-done` and `sync-plan` take an optional `--state`. A node of a definition may carry `role`,
  one of `grammar.step_roles`. Keys and flags added only.

### Upgrading

- **A product design run waiting at its direction checkpoint when you update** cannot go on with the
  new direction step. Finish it on the plugin version it started with, or start it again.

- **A run in flight whose older plugin version is still on disk** finishes on that version. Started without `--publish`, it is not asked about pushing. Started with it, it still asks whether to push the branch, and its last step still pushes and opens the pull request; your CLI's permissions decide that push.
- **A development run in flight whose plugin files were replaced by the update** warns that its definition changed and goes on with the updated workflow. It may ask you to approve the plan twice: the checkpoint `planning-approval-publish` stays for such runs alone, and asks only that. It finishes without committing, pushing or opening a pull request, even if it was started with `--publish`; take those steps yourself. It also no longer skips by itself a step that does not apply or that you turned down, such as the browser checks or the user documentation: say that the step should be recorded as skipped, its checkpoint too, and the run goes on, or start a new run.
- **A workflow of your own with a `grants:` line** needs no change. The key is ignored with a warning, and a run in flight carries on as it started, with the steps and checkpoints it would have skipped still skipped. Remove the line once no such run is in flight, since an edited workflow reads as changed.
- An overlay of development that names `planning-approval-publish` still loads, though no new run reaches that checkpoint. Name `planning-approval` instead: the entry goes away in a later release, together with the ignored `publish` input.
- A gate in your own workflow whose continue had `grants:` no longer counts as more than a plain continue: a skip guard on it may now skip it, and an `auto_continue` entry for it in `.maister/config.yml` now continues it. Once no run of the workflow is in flight, remove the line, and the guard or the entry too if you want the gate asked.
- An ejected workflow, or one of your own, with a step that pushes or opens a pull request still does so. The question before that step no longer says it by itself: say it in that gate's own question, or remove the step.

## 3.1.0

Maister 3.1 adds to 3.0 and removes nothing: your commands, `.maister/` directory, configuration
and own workflows work unchanged, and nothing in a project needs converting.

### What's new

- **Pages Maister draws itself.** Each main document's HTML page is drawn from its Markdown after
  every change, so it always matches, and the dashboard opens on one band saying where the run
  stands. See [Workflows](https://github.com/SkillPanel/maister/blob/master/docs/workflows.md).
- **The mockup shell.** Every mockup version is published into one viewer, with the screens grouped
  by decision, desktop and phone frames, Compare and a picture of each screen. See
  [Mockups](https://github.com/SkillPanel/maister/blob/master/docs/mockups.md).
- **Mockups closer to your product.** A mockup of an existing screen starts from that screen as it
  is, a screen can have a phone version, and a turn can read a folder of your source material.
- **Fewer and plainer questions.** A point the code, the docs or an earlier answer already settles
  is no longer asked but listed at the next checkpoint, and questions carry no file paths.
- **Fix the findings first.** Development's verification checkpoint can send the run back to make
  the fixes you name and verify the whole change again.
- **Models handed in when a session starts.** A script or CI job that starts the session can set
  `MAISTER_SUBAGENTS` to choose the subagents' models for every project. See
  [Configuration](https://github.com/SkillPanel/maister/blob/master/docs/configuration.md#models-handed-in-when-a-session-starts).
- **Agents stop what they start.** A server, watcher or browser an agent starts is stopped before
  it returns; one it could not stop is listed in the run's report.
- **Standards you can trace.** Each task group's report lists the standards it applied, and
  `/maister:init` copies the starter standards writable, so you can edit them. See
  [Standards](https://github.com/SkillPanel/maister/blob/master/docs/standards.md).
- **Smoother on GitHub Copilot CLI.** A run's first question no longer fails, and the docs show how
  to approve the engine's commands so a run does not stop at every step. See
  [Maister on GitHub Copilot CLI](https://github.com/SkillPanel/maister/blob/master/docs/copilot.md#approving-the-engines-commands).
- **For workflow authors.** A definition can name each checkpoint's kind, and a workflow may open on
  a checkpoint. See
  [Extending Maister](https://github.com/SkillPanel/maister/blob/master/docs/extending.md).

### Upgrading

From your shell:

```bash
claude plugin marketplace update maister-plugins
claude plugin update maister@maister-plugins
```

Then run `/reload-plugins` or start a new session. On Copilot CLI, run
`copilot plugin update maister@maister-plugins`.

## 3.0.0

Maister 3.0 runs every workflow on a workflow engine. Each of the six built-in workflows
(`development`, `research`, `performance`, `migration`, `product-design` and `mockup-studio`) is a
definition: a graph of steps and checkpoints that the engine copies into the run's state when the
run starts, then works through. The workflow, quick and standards commands keep their names, and
your project's `.maister/` directory needs no conversion. This is a major version because two
things a 2.x user relies on change: Node.js 20 is now required, and a task started on 2.x is not resumed by 3.0. Read
**Breaking changes** and **Upgrading** below, and the
[migration guide](https://github.com/SkillPanel/maister/blob/master/docs/upgrading-from-2x.md),
before you install over a project with work in flight.

### What's new

- **Autopilot no longer answers a checkpoint.** Under Copilot CLI's autopilot a run works through
  its steps and Copilot answers the in-step questions, shown as "Answered by the host" and tagged
  "Copilot", but once the plugin's hook has reported on a question in the run, the engine refuses
  any checkpoint answer no person gave, so the run waits until you switch to interactive mode and
  resume.
- **Six built-in workflows on one engine.** Every change to a run's state goes through the engine,
  which refuses what the graph does not allow: a step recorded as done before the checkpoint in
  front of it has an answer, an answer the checkpoint does not offer, a run closed while steps it
  can still reach have not run. A resumed run continues from the graph it copied at its start, so
  a plugin upgrade does not change the steps and checkpoints of a run already in flight.
- **The mockup studio.** `/maister:mockup-studio` draws one new version of a set of mockups each
  time you call it, never asks a question, and keeps every earlier version. `--turn "<note>"`
  draws the next version; `--ground` rebuilds the grounding pack. The grounding pack, in
  `.maister/docs/design-context/`, holds your product's colours, fonts, layout and copy, harvested
  from the codebase, so the screens look like your product. It is built on the first mockup.
  Development and product design draw their mockups through it. See
  [Mockups](https://github.com/SkillPanel/maister/blob/master/docs/mockups.md).
- **Your own workflows and overlays.** A project can define a workflow in
  `.maister/workflows/<name>.yml`, with the plain-language prose for its steps in `<name>.md`
  beside it, and run it like a built-in with `/maister:run <name>`: the same checkpoints,
  dashboard and resume. A step can be prose, one of your skills, one of your agents, or another
  workflow. An overlay adds, tunes or disables steps of a built-in without copying it.
  `/maister:run <name> --check` validates a workflow without starting it, `/maister:run --list`
  shows what the project defines, and `/maister:work` offers one when your task matches it.
  `/maister:workflow-author` interviews you and writes the files. See
  [Extending Maister](https://github.com/SkillPanel/maister/blob/master/docs/extending.md).
- **Checkpoints that can send a run back.** A checkpoint that closes a document offers **revise**
  beside continue and stop. It sends the run back to the step that wrote the document, with a
  note you pick from suggestions or type yourself. That step and everything after it run again,
  and the checkpoint asks once more. A safety ceiling of ten revisions per checkpoint stops a
  runaway loop; after it, the checkpoint offers continue and stop alone.
- **Checkpoints you can read at a glance.** A checkpoint asks one line, and the option to continue
  shows what was done, what runs next, the files to review, the risks still open and who settled
  each decision. On GitHub Copilot CLI the same content is in the question itself.
- **Obvious fixes without a question.** When verification finds issues, in development and
  performance and in migration's issue resolution, every fix that is clear and not risky is made
  without asking, and the run re-checks on its own, up to two times. Only then does it ask about
  what is left. The next checkpoint lists every fix made without asking.
- **A question per finding.** When the specification audit or verification leaves a finding that
  needs your decision, each is asked on its own: the reviewer's proposed change, the alternatives,
  "Accept the risk and list it", the recommended choice with its reason, and the evidence.
  Questions inside a step say what they are about in their own text. In research and product
  design, each design decision is asked one area at a time, with every alternative, its pros and
  cons and a recommendation.
- **Every specification audited before you approve it.** In development and performance, an
  independent agent audits each specification against the codebase before the specification
  checkpoint. It fixes what has one obvious fix and asks you each finding that needs a decision.
  The checkpoint then shows what the audit fixed and what is still open, so the audit has no
  checkpoint of its own. In development and migration the specification step asks only the choices
  still open, such as an approach or an assumption the analysis could not settle; everything else
  is written into the specification as drafted or assumed, for you to review at the checkpoint.
- **Three reviews, sized to your project.** Verification runs your full test suite, your lint,
  type and build checks, and three reviews, each by its own agent: spec conformance, code risk
  and simplicity. They judge against a project profile, the `project` block `/maister:init` writes
  to `.maister/config.yml`, so a command-line tool is not asked for rate limiting. Each review
  also runs on its own: `/maister:reviews-spec`, `/maister:reviews-code-risk` and
  `/maister:reviews-simplicity`.
- **Subagent models per call.** The `subagents` block of `.maister/config.yml` sets the model and
  effort each kind of agent runs on, per workflow or step if you want. Every agent call carries
  the values that apply. By default the reviewers get a stronger model than the clerical agents.
  See [Configuration](https://github.com/SkillPanel/maister/blob/master/docs/configuration.md).
- **A one-page research explainer.** With HTML pages on, each research run writes
  `outputs/research-explainer.html`: the findings in plain words, for a reader who has not read the
  report. It is rewritten as you decide the solution and the design, and each section links to the
  report section that holds its evidence. Every figure on it is one the sources state. Each research
  checkpoint lists it first.
- **Explainers beyond research.** With HTML pages on, four more pages each answer one question
  from several documents, with every figure one a source states and every section linked to its
  evidence. Development writes `implementation/spec-explainer.html` once the audit is done, before
  you approve the specification, and `verification/change-explainer.html` at the end: what was
  built, whether it is safe to merge and what is left. Performance writes
  `verification/performance-explainer.html`: what was slow, what changed and how much faster it
  is. Product design writes `outputs/product-explainer.html` beside the brief, for stakeholders.
- **A live dashboard.** Each run's `dashboard.html` follows the run as it goes: its steps, the
  decisions made and who made them, and the risks still open.
- **Context packs.** `/maister:development`, `/maister:research` and `/maister:product-design`
  take `--context=PATH`: a file or a folder that the run copies into its task directory and reads
  as background at every step.
- **More ways into development.** `/maister:development` takes `--design=PATH`, a product-design
  or quick-design task whose chosen screens become binding references for the plan, the
  implementation and the browser checks; `--architecture=PATH`, a high-level design the
  specification and the plan work within; and `--publish`, which makes approving the plan also
  approve publishing: the run commits on a branch of its own, pushes it and opens a pull request.
  It never merges.
- **Quick design.** `/maister:quick-design` settles one small design question: the options, a
  recommendation, your decision and a one-page record, with a sketch per option when sketches
  help.
- **Built-in standards in nine groups.** The standards Maister ships are grouped as `global`,
  `testing`, `frontend`, `backend`, `data`, `cli`, `mobile`, `jobs` and `infra`. `/maister:init`
  recommends the groups that fit the code it finds, each with its reason, and you take them or
  choose group by group; `global` and `testing` are always recommended. For a project set up on an
  earlier version, `/maister:standards-update --built-in` reviews the built-in rules that changed
  since: rules nobody edited in one question, each rule your team edited on its own, and your own
  rules never. See
  [Standards](https://github.com/SkillPanel/maister/blob/master/docs/standards.md).
- **Lessons kept across runs.** A development, performance or migration run ends by filing what
  the next change should know as standard candidates in `.maister/standard-candidates/`, at most
  five new ones per run. A lesson an earlier run already filed counts as one more sighting, not a
  second candidate. `/maister:standards-update` offers them and recommends one only when two runs
  or more have met it, or when it guards against a named security or data-loss failure. You choose
  which to add and can dismiss the rest with a reason; neither is offered again. A candidate no
  second run meets within 30 days expires. A run never writes a standard itself. Commit the folder
  with your standards, so candidates and dismissals reach your whole team.
- **Update a branch in one command.** `/maister:update-branch` merges the default branch into the
  current one without committing, resolves conflicts from the branch's own intent, runs the
  project's checks and commits the merge. It never pushes, stashes or resets. When the branch
  carries an unfinished run, the run's review afterwards counts only the run's own work, not what
  the merge brought in. `--onto <ref>` merges another branch instead. See the
  [Command Reference](https://github.com/SkillPanel/maister/blob/master/docs/commands.md).
- **Fewer pages and approvals, per workflow.** A `workflows` block in `.maister/config.yml` changes
  a workflow, built-in or your own, without a custom workflow or an overlay. `html_companions`
  says which of a step's documents get an HTML page; an empty list means none. `explainers` turns
  a step's explainer page off. `auto_continue` lists approvals the run takes without asking: it
  takes the continue option, records the decision as the project config's and shows one line in
  place of the question. Only an approval with a single continue option that grants nothing can be
  listed, so one that also allows a push and a pull request is always asked. A listed approval is
  still asked when the step before it recommends revising or stopping. A run reads the block when
  it starts, so an edit applies to the next run. See
  [Configuration](https://github.com/SkillPanel/maister/blob/master/docs/configuration.md).
- **GitHub Copilot CLI.** The `maister` plugin runs the same six workflows on the same engine,
  and its commands are typed as on Claude Code: `/maister:<name>`, not a bare `/development`.
  The plugin now ships hooks there too: a reminder at session start and the guard that stops
  subagents from running commands that throw work away. See
  [Maister on GitHub Copilot CLI](https://github.com/SkillPanel/maister/blob/master/docs/copilot.md).
- **Hooks on Node.js.** Every hook is a Node.js script with no dependencies. None needs bash or jq,
  so they run on Windows too.

### Removed

- **The prose orchestrators.** In 2.x each workflow was a long prose skill that the session
  followed phase by phase. In 3.0 the definition is the workflow, and each workflow's command hands
  the run to the engine. There is no second way to run a built-in workflow.
- **Four review commands.** `/maister:reviews-code` is replaced by `/maister:reviews-code-risk`,
  and `/maister:reviews-pragmatic` by `/maister:reviews-simplicity`.
  `/maister:reviews-reality-check` is gone: `/maister:reviews-spec` checks a change against its
  specification, and the run's claims against evidence. `/maister:reviews-production-readiness` is
  gone: `/maister:reviews-code-risk` covers resilience, security and operational hygiene for the
  way your project is deployed. `/maister:reviews-spec-audit` is unchanged.
- **Flags.** `--type` on development: the analysis finds out whether the task fixes a reproducible
  defect, and writes a failing test first if so. `--code-review` on development: the three reviews
  always run. `--audit` and `--no-audit` on development: every specification is audited before you
  approve it. `--no-visual` on product design: set `mockup_format: ascii` in `.maister/config.yml`
  for mockups drawn as text. `--scope` on `reviews-code` and `--target` on
  `reviews-production-readiness` went with their commands.
- **The bundled browser server.** The plugin no longer starts a Playwright MCP server. Browser
  checks, user documentation with screenshots and the mockup gallery use the browser tool your
  session has: `playwright-cli` first, then a Playwright MCP server you configured, Claude in
  Chrome or the Claude desktop app's built-in browser. Without one, those steps are offered
  without the browser.
- **Approvals that asked nothing new.** Development no longer stops to approve a bug fix's passing
  test; its evidence reaches the verification checkpoint instead. Performance no longer stops to
  approve the checks you just chose. Development's mockups have no review loop of their own: the
  mockup checkpoint's revise sends them back.

### Breaking changes

- **Node.js 20 or newer is required.** In 2.x, Node.js was needed only for HTML mockups. In 3.0
  every workflow runs on the engine, which needs it. Without it, a workflow command stops before it
  creates a task directory and says why.
- **A task started on 2.x is not resumed.** Given a 2.x task directory, `/maister:work`,
  `/maister:run` and each workflow's own command say so and change nothing in it. Its files stay
  readable in place. Development, research and product design can take it as background with
  `--context` in a new run.
- **`--from=PHASE` and `--reset-attempts` are declined.** A resumed run works out what is ready
  from its graph, so there is no phase to jump to and no attempt counter to reset. Both flags are
  declined by name and the run continues without them. To go back inside a run, choose revise at a
  checkpoint.

### Upgrading

The [migration guide](https://github.com/SkillPanel/maister/blob/master/docs/upgrading-from-2x.md)
has every step in detail.

1. **Finish 2.x work on 2.x first**, or plan to start it again on 3.0.
2. **Install Node.js 20 or newer** where you run Claude Code or Copilot CLI. `node --version` shows
   what you have.
3. **Update the plugin.** Automatic updates are off for this marketplace unless you turned them
   on. From your shell:

   ```bash
   claude plugin marketplace update maister-plugins
   claude plugin update maister@maister-plugins
   ```

   Then run `/reload-plugins` or start a new session. On Copilot CLI:
   reinstall once under the new plugin name, as [Maister on GitHub Copilot CLI](https://github.com/SkillPanel/maister/blob/master/docs/copilot.md)
   shows; after that, `copilot plugin update maister@maister-plugins`.
4. **Expect one new permission prompt.** The engine records each step of a run with a command of
   its own. Approve it with "don't ask again", or allow it in your permission settings.
5. **Add a browser tool** if you use browser checks, user documentation with screenshots or the
   mockup gallery: `npm install -g @playwright/cli` for `playwright-cli`, a Playwright MCP server,
   Claude in Chrome or the Claude desktop app's built-in browser. On Copilot CLI, use
   `playwright-cli`.

**To stay on 2.x**, install the 2.x maintenance line. Only one Maister channel can be enabled at a
time, so uninstall the other first:

```bash
/plugin uninstall maister@maister-plugins
/plugin marketplace add SkillPanel/maister#release/2.x
/plugin install maister@maister-plugins-2x
```

On Copilot CLI:

```bash
copilot plugin uninstall maister-copilot@maister-plugins
copilot plugin marketplace add SkillPanel/maister#release/2.x
copilot plugin install maister-copilot@maister-plugins-2x
```

The 2.x line receives fixes only, with no new features, for six months, until **28 May 2027**.
