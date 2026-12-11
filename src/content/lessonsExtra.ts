// Extra tracks: reading punches (tells, feints, rhythm) and fixing the problems boxers most
// often run into. Written for an experienced amateur — short, practical, honest.
import type { Practice, QuizQ, Track } from './lessons';

const read = (o: Partial<Extract<Practice, { type: 'read' }>> & { reps: number; pass: number }): Practice =>
  ({ type: 'read', feintRate: 0, tellAmp: 1, label: false, ...o });

const TELLS_QUIZ: QuizQ[] = [
  { q: 'His rear heel turns and his right shoulder starts forward. What’s coming?', options: ['Jab', 'Right hand (cross)', 'Lead hook', 'Nothing'], answer: 1, why: 'The rear foot and hip have to turn to throw the cross. The heel is often the first thing that moves.' },
  { q: 'His lead elbow lifts out to the side.', options: ['Jab', 'Uppercut', 'Lead hook', 'Body jab'], answer: 2, why: 'A hook needs the elbow up near shoulder height. If it lifts early, the hook is loading.' },
  { q: 'He suddenly drops his level by bending the knees.', options: ['Uppercut or body shot', 'Jab to the head', 'He’s tired', 'Lead hook upstairs'], answer: 0, why: 'Dropping the level loads the legs for an uppercut, or brings him down to body height.' },
  { q: 'His eyes flick down to your stomach.', options: ['Head shot', 'Body shot', 'Clinch', 'Feint to the head'], answer: 1, why: 'Many fighters look where they’re about to hit. A glance at the body often comes before a body shot. Good fighters use the same look as a feint.' },
  { q: 'Where should your eyes rest?', options: ['On his gloves', 'Locked on his eyes', 'Upper chest and shoulders, soft focus', 'On his feet'], answer: 2, why: 'Hands are fast and can fake. Shoulders and chest have to move for a real punch, and peripheral vision still catches the hands and feet.' },
  { q: 'His shoulder twitches but his hips and feet don’t move.', options: ['Big right hand coming', 'Probably a feint', 'A hook', 'He’s about to clinch'], answer: 1, why: 'Real power punches commit the hips and feet. Shoulder-only movement is usually a feint or a pawing jab.' },
  { q: 'A hook is coming. Best defence?', options: ['Slip toward it', 'Roll under it (knees, U-shape)', 'Lean back with chin up', 'Turn away'], answer: 1, why: 'Hooks come round the side, so slipping can move you into them. Rolling under takes your head off the path.' },
  { q: 'Orthodox vs orthodox: slipping the jab to the outside means moving your head to your…', options: ['Left', 'Right', 'Straight back', 'Down only'], answer: 1, why: 'His jab comes from his left, which is on your right. Slipping right puts you outside his arm and away from his right hand.' },
  { q: 'He takes a sharp breath and his shoulders tense.', options: ['He’s about to throw a flurry', 'He’s relaxing', 'He wants to clinch', 'Nothing'], answer: 0, why: 'A big inhale and tension often come right before a burst of punches. Get ready to move or tie him up.' },
  { q: 'He steps in with his lead foot.', options: ['Back away in a straight line', 'Expect a punch: the step is closing the range', 'Drop your hands to bait him', 'Nothing'], answer: 1, why: 'Most punches need range first. A step in is often the first part of an attack, so it’s your moment to move or counter.' },
];

export const EXTRA_TRACKS: Track[] = [
  {
    id: 'reading', title: 'Reading punches', blurb: 'What a body does before a punch, where to look, feints and rhythm — then the bot tests you.',
    lessons: [
      { id: 'r-tells', title: 'The tells', demo: ['guard', 'cross'],
        explain: [
          'Almost every punch has to load before it fires. Fighters call this telegraphing. The shoulders, hips, feet and eyes give it away before the glove moves.',
          'You don’t read the glove: it’s too fast. You read what moves first.',
        ],
        sections: [
          { h: 'Common tells', items: [
            'Shoulder twitch or lift → a straight punch from that side.',
            'Hand pulls back or drops slightly → a wind-up, usually the rear hand.',
            'Elbow lifts or flares out → a hook is loading.',
            'Weight shifts forward / rear heel turns → cross or rear hand.',
            'Knees dip, level drops → uppercut or body shot.',
            'Eyes glance at a target → they often hit where they look.',
            'Sharp breath in, shoulders tense → a burst of punches.',
            'Step in / closing distance → they need range first. The step is the warning.',
          ] },
          { h: 'Remember', items: [
            'Everyone has their own tells. In sparring, spend the first round just watching.',
            'It works both ways: everything here is also how they read YOU.',
          ] },
        ],
        practice: { type: 'quiz', questions: TELLS_QUIZ, pass: 0.7 }, pass: '7 of 10 right.' },
      { id: 'r-where', title: 'Where to look', demo: ['guard'],
        explain: [
          'Soft focus on the upper chest, around the collarbones. Don’t stare at the gloves.',
          'From there your peripheral vision catches both hands, the shoulders and the feet. A real punch has to move the chest and shoulders.',
          'Distance buys reading time. Just outside his range you can see things coming. Inside it you mostly can’t, so move your head on instinct instead.',
        ],
        practice: read({ reps: 10, pass: 0.7, tellAmp: 1, label: true, slow: 1.5 }), pass: 'Read 7 of 10 (tells shown big and named on screen).',
        honesty: 'The bot judges whether your head moved off the line in time. It can’t see where your eyes are looking, so be honest with yourself about that part.' },
      { id: 'r-straights', title: 'Reading the jab & cross', demo: ['jab', 'slipRight', 'cross', 'slipLeft'],
        explain: [
          'Jab: the lead shoulder lifts, often with a small step or a flick of the lead hand. It’s fast and short, so react small.',
          'Cross: the rear heel turns, hips open, rear shoulder drives forward. Some fighters drop or pull the hand back first.',
          'Answer: slip the jab to the outside, slip the cross to the outside, or pull back just out of range. Keep your eyes on him while you move.',
        ],
        practice: read({ reps: 12, pass: 0.7, moves: ['slipLeft', 'slipRight'], tells: ['shoulder', 'cock', 'weight', 'step'], tellAmp: 0.9, slow: 1.2 }), pass: 'Get off the line on 9 of 12.' },
      { id: 'r-hooks', title: 'Reading hooks', demo: ['leadHook', 'roll'],
        explain: [
          'The elbow lifts, the weight shifts toward the hooking side, the shoulder turns away. It often follows a straight (2-3).',
          'Answer: roll under it with the knees in a U-shape, not by bending at the waist. Don’t slip into a hook.',
          'Come up on the other side with your hands home and a punch loaded.',
        ],
        practice: read({ reps: 12, pass: 0.7, moves: ['roll', 'duck'], tells: ['elbow', 'weight', 'dip'], tellAmp: 0.9, slow: 1.2 }), pass: 'Roll under 9 of 12.' },
      { id: 'r-feints', title: 'Feints vs real punches', demo: ['guard', 'jab'],
        explain: [
          'A feint is a tell without the punch. Shoulder, hand or a stamp, but the hips and feet don’t commit.',
          'Real power punches move the hips and the feet. Shoulder-only means probably a feint.',
          'React small. A tiny slip costs nothing if it was a feint. A big panic move leaves you out of position for the real one.',
          'Good fighters feint, then throw the real punch while you’re still reacting. Stay calm, then make them pay.',
        ],
        practice: read({ reps: 14, pass: 0.7, feintRate: 0.4, tellAmp: 0.85 }), pass: '10 of 14 right: off the line on punches, calm on feints.' },
      { id: 'r-rhythm', title: 'Rhythm, patterns & setups', demo: ['jab', 'jab', 'cross'],
        explain: [
          'Most fighters punch on a rhythm, and they repeat what worked. Count it.',
          'Classic setups: jab to hide the cross, double jab into the right hand, 1-2 into the hook, feint low then go high.',
          'Once you see the pattern, move early on the second punch. Break their rhythm with your own jab and feints.',
        ],
        practice: read({ reps: 16, pass: 0.65, feintRate: 0.25, tellAmp: 0.65 }), pass: '65% read right with subtle tells.' },
      { id: 'r-flinch', title: 'Stop flinching: eyes open', demo: ['guard', 'slipLeft'],
        explain: [
          'Blinking and turning away is a reflex. It protects your eyes, but you can’t defend what you can’t see.',
          'You retrain it with lots of slow, safe reps. Watch the punch come, make a small slip, keep your eyes on the chest.',
          'Breathe out as you move: holding your breath makes you tense, and tension makes you flinch.',
          'Flinching usually means you’re unsure of your defence. The more slips and rolls you own, the less you flinch.',
        ],
        practice: read({ reps: 12, pass: 0.7, tellAmp: 0.9, slow: 1.1 }), pass: 'Off the line 9 of 12 — eyes open (on your honour).',
        honesty: 'The camera can’t see your eyes. Use this to build the habit. Partner drills (light touch sparring, a partner tapping your guard) are the real fix.' },
    ],
  },
  {
    id: 'problems', title: 'Fix common problems', blurb: 'The habits that cost boxers the most — why they happen, the fix, and a drill.',
    lessons: [
      { id: 'pb-hands', title: 'Dropping your hands', demo: ['jab', 'guard'],
        explain: ['The most common fault in boxing, and one of the hardest to fix. Tired shoulders sag, and the hand that isn’t punching drifts.'],
        sections: [
          { h: 'Why it happens', items: ['Fatigue in the shoulders.', 'Watching your own punch instead of the opponent.', 'The rear hand drops on the lead hook, even for experienced fighters.'] },
          { h: 'The fix', items: ['The non-punching glove touches the cheekbone, not just “near the face”.', 'Return along the same line you punched on, faster than you threw.', 'Shoulder endurance: guard holds and light shadowboxing with hands high.'] },
        ],
        practice: { type: 'drill', combo: '1-2-3', reps: 10, criteria: '10 clean 1-2-3s: both hands home, fast return', strictReturn: true }, pass: '10 clean with strict return time.' },
      { id: 'pb-breath', title: 'Holding your breath', demo: ['jab', 'cross'],
        explain: ['Beginners tire fast because they stop breathing, especially while punching and defending. Holding your breath also makes you tense and slow.'],
        sections: [
          { h: 'The fix', items: ['Short, sharp exhale through the nose with every punch (“tss”). Mouthpiece in, mouth closed.', 'Breathe out as you slip or roll too.', 'Set your pace to your breathing: if you can’t breathe, you’re going too hard.', 'Train with your mouthpiece in so it feels normal.'] },
        ],
        practice: { type: 'shadow', rounds: 1, roundSec: 120, passClean: 0.6, maxGuardDrops: 5 }, pass: 'A 2-minute round, 60% clean — hiss on every punch.',
        honesty: 'The camera can’t hear or see your breathing. The round just gives you reps; the breathing is on you.' },
      { id: 'pb-gas', title: 'Gassing out', demo: ['jab', 'guard'],
        explain: ['Usually caused by tension, breath-holding and a bad pace, not just fitness.'],
        sections: [
          { h: 'The fix', items: ['Relax between punches: only tense at impact.', 'Work behind the jab and pick your moments to burst.', 'Rounds: win the first 30 s and the last 30 s, breathe in the middle.', 'Fitness: rope, intervals, and conditioning rounds (Conditioning screen).', 'Recovery days count. Overtraining makes you gas sooner.'] },
        ],
        practice: { type: 'shadow', rounds: 2, roundSec: 120, passClean: 0.6, maxGuardDrops: 6 }, pass: 'Two rounds, 60% clean, no gassing out.' },
      { id: 'pb-tension', title: 'Too tense / arm punching', demo: ['cross', 'leadHook'],
        explain: ['Tense shoulders make you slow and tired, and your punches get pushed instead of snapped. Power comes from the legs and hips turning, not from squeezing the arm.'],
        sections: [
          { h: 'The fix', items: ['Loose hands and shoulders until the moment of impact, then a quick squeeze.', 'Turn the hip and shoulder through every power punch.', 'Snap it back: a fast return is a sign of a relaxed punch.'] },
        ],
        practice: { type: 'drill', combo: '1-2', reps: 10, criteria: '10 relaxed, snapping 1-2s with a shoulder turn' }, pass: '10 clean.' },
      { id: 'pb-telegraph', title: 'Telegraphing your own punches', demo: ['jab', 'cross'],
        explain: ['Everything in “Reading punches” works against you too. Pulling the hand back, dipping the shoulder or looking at the target lets them see it coming.'],
        sections: [
          { h: 'The fix', items: ['Punch straight from where the hand is. No wind-up.', 'Keep your eyes on the chest, not the target.', 'Mix in feints so your tells become lies.', 'Film yourself (Record) and watch the first frames of each punch.'] },
        ],
        practice: { type: 'drill', combo: '1-1-2', reps: 8, criteria: '8 clean 1-1-2s straight from the guard', strictReturn: true }, pass: '8 clean.',
        honesty: 'The tracker only counts punches that start from your guard, so a wind-up is likely to read as unclear. It can’t flag every small tell, so check your recordings.' },
      { id: 'pb-centre', title: 'Standing still after punching', demo: ['jab', 'cross', 'roll'],
        explain: ['After a combo your head is right where you just were, on the centre line. That’s when counters land.'],
        sections: [
          { h: 'The fix', items: ['Every combo ends with a head move, a step out, or both.', 'Don’t admire your work. Punch, move, reset.'] },
        ],
        practice: { type: 'drill', combo: '1-2-roll', reps: 8, criteria: '8 clean 1-2 then roll' }, pass: '8 clean.' },
      { id: 'pb-chin', title: 'Chin up / eyes on the floor', demo: ['guard'],
        explain: ['A raised chin is the knockout button. Looking down when you throw means you can’t see what comes back.'],
        sections: [
          { h: 'The fix', items: ['Chin down, tucked behind the lead shoulder, eyes looking up through your brows.', 'When you change levels, bend the knees and keep your eyes on him.'] },
        ],
        practice: { type: 'guard', seconds: 45, label: 'Chin tucked, eyes up, hands home' }, pass: 'Good position 80% of 45 s.' },
      { id: 'pb-stance', title: 'Feet: square, crossed or narrow', demo: ['guard', 'pivot'],
        explain: ['A bad stance throws off your balance, power and head movement. Square stance = easy target. Narrow = no balance. Crossed feet = easy to knock over.'],
        sections: [
          { h: 'The fix', items: ['Feet a bit wider than shoulders, lead toe and rear heel roughly in line.', 'Step-drag: the foot nearest the direction you’re going moves first.', 'After every combo, check your feet are back to base.'] },
        ],
        practice: { type: 'guard', seconds: 60, label: 'Move around in stance — never cross your feet' }, pass: 'Stance held 80% of 60 s.' },
      { id: 'pb-overreach', title: 'Over-reaching & falling in', demo: ['jab', 'stepBack'],
        explain: ['Leaning in to reach puts your head forward of your front knee: off balance and easy to counter.'],
        sections: [
          { h: 'The fix', items: ['Your nose never goes past your front knee.', 'If you can’t reach, step in. Don’t lean.', 'Find your range with the jab first.'] },
        ],
        practice: { type: 'drill', combo: '1-2', reps: 10, criteria: '10 clean 1-2s, balanced, fast return', strictReturn: true }, pass: '10 clean.' },
      { id: 'pb-loadup', title: 'Loading up & headhunting', demo: ['jab', 'cross', 'leadHook'],
        explain: ['Big single shots are easy to read and easy to counter. Only going to the head makes you predictable.'],
        sections: [
          { h: 'The fix', items: ['Throw in combinations; the punch that lands is usually the 2nd or 3rd.', 'Go to the body: it brings the hands down and drains their gas.', 'Change levels within a combo: body, then head.'] },
        ],
        practice: { type: 'pads', combos: 12, passClean: 0.65, list: ['1-2b-3', '1b-2-3', '3b-3-2', '2b-3-2'] }, pass: '65% clean pad combos with body work.' },
      { id: 'pb-ropes', title: 'Getting stuck on the ropes', demo: ['pivot', 'stepBack'],
        explain: ['Backing straight up is how you end up on the ropes or in the corner, where pressure fighters want you.'],
        sections: [
          { h: 'The fix', items: ['Move back and to the side, never straight back.', 'Pivot off the ropes: lead-foot pivot and you’re out.', 'If you’re stuck: tight guard, roll, punch your way out with short shots, then angle off.', 'Drill it: shadowbox a round imagining the ropes 1 m behind you.'] },
        ],
        practice: { type: 'shadow', rounds: 1, roundSec: 120, passClean: 0.6, maxGuardDrops: 5 }, pass: 'One round: 60% clean, moving off the line.',
        honesty: 'The camera can’t see where the ropes are. This round is for practising the pattern.' },
      { id: 'pb-tall', title: 'Fighting someone taller', demo: ['slipRight', 'cross', 'leadHook'],
        explain: ['Their reach keeps you at the end of their jab. You have to get past it.'],
        sections: [
          { h: 'The fix', items: ['Slip the jab and step in behind it. Don’t walk in on the centre line.', 'Get inside their range, where their long arms are cramped.', 'Dig to the body early and often.', 'Keep moving side to side. Standing still in front of a tall fighter is the worst place.'] },
        ],
        practice: { type: 'pads', combos: 12, passClean: 0.65, list: ['slipR-2-3', 'slipL-3-2', 'roll-3b-3', '1b-2-3'] }, pass: '65% clean: slip, get in, punch.' },
      { id: 'pb-pressure', title: 'Against a pressure fighter', demo: ['jab', 'pivot'],
        explain: ['They walk you down and smother you. If you don’t make them pay for coming in, they’ll keep coming.'],
        sections: [
          { h: 'The fix', items: ['Jab early and often: it breaks their rhythm and makes them reset.', 'Pivot and angle off instead of backing up.', 'Counter as they step in: the step is the tell.', 'Tie them up when they get close, then reset.'] },
        ],
        practice: { type: 'pads', combos: 12, passClean: 0.65, list: ['1-1', '1-2-pull-2', 'slipR-2', '1-roll-3-2'] }, pass: '65% clean.' },
      { id: 'pb-southpaw', title: 'Orthodox vs southpaw', demo: ['cross', 'jab'],
        explain: ['Lead hands clash, and the usual angles are reversed. Most orthodox fighters see southpaws rarely, so it feels strange.'],
        sections: [
          { h: 'The fix', items: ['Get your lead foot outside theirs. Whoever owns the outside foot owns the angle.', 'The rear straight (2) is your main weapon: it goes straight down the middle.', 'Jab to the body, and use the lead hook as they step in.', 'Move to your left, away from their power hand.'] },
        ],
        practice: { type: 'pads', combos: 12, passClean: 0.65, list: ['2', '1b-2', '1-2-3', '2-3-2'] }, pass: '65% clean, cross-heavy.',
        honesty: 'The bot holds mitts like an orthodox trainer. This builds the cross-heavy patterns, but it can’t imitate a southpaw’s angles.' },
      { id: 'pb-fear', title: 'Fear of getting hit', demo: ['guard', 'roll'],
        explain: ['Everyone feels it. It’s the body protecting itself. It shrinks as your defence gets better.'],
        sections: [
          { h: 'The fix', items: ['Build defence you trust: slips, rolls, a tight shell (Defence track).', 'Spar at your level and light. Hard sparring too early teaches fear, not boxing.', 'Most punches feel worse in your head than in real life.', 'Breathe and keep your eyes open. Fear wants you to freeze and blink.'] },
        ],
        practice: read({ reps: 10, pass: 0.7, tellAmp: 1, slow: 1.4 }), pass: 'Off the line 7 of 10 — slow, safe reps.' },
      { id: 'pb-nerves', title: 'Adrenaline & first-fight nerves', demo: ['guard', 'jab'],
        explain: ['Adrenaline makes you tense, speeds up your breathing and can make you gas in the first round.'],
        sections: [
          { h: 'The fix', items: ['Same warm-up routine every time: shadow, breathing, the first combo you’ll throw.', 'Slow breathing: in for 4 through the nose, out for 6.', 'Have a simple plan for round one: jab, move, find your range.', 'Nerves are normal. Every boxer has them.'] },
        ],
        practice: { type: 'none' }, pass: 'Read and mark as done.' },
      { id: 'pb-recovery', title: 'Overtraining & recovery', demo: ['guard'],
        explain: ['Going too hard too often is one of the most common mistakes. You get stronger while you recover, not while you train.'],
        sections: [
          { h: 'The fix', items: ['At least one or two easy or rest days a week.', 'Sleep is the best recovery there is.', 'Signs of overtraining: heavy legs, bad sleep, irritability, punches feel slow.', 'Use “I’m gassed” honestly. The app eases off and logs it without breaking your streak.'] },
        ],
        practice: { type: 'none' }, pass: 'Read and mark as done.' },
    ],
  },
];
