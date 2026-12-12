# Soulbound: Exact Range and Movement

Automates the core book's "Exact Range and Movement" variant rules for the Warhammer Age of Sigmar: Soulbound system on Foundry VTT v14.

**Install:** unzip into `Data/modules/` so the folder is `Data/modules/soulbound-exact-measurement/`, restart Foundry, then enable it in your world.

**Zone spells and miracles:** if the Target field mentions "Zone", casting asks you to click a grid intersection within range. Spells with no range ("your Zone") centre on the caster automatically. Everything in a 15-ft radius (any square touched) is targeted. Spells that say "enemy" only target creatures hostile to the caster. The circle is left on the map as a Region (setting: always, lasting spells only, or never); instant spells clear themselves after a few seconds, and the GM can remove the rest with the "Clear spell zones" button in the Token controls.

**Weapon attacks:** ranged and thrown weapons check distance to the first target. Beyond optimum range, the roll dialog adds a toggleable "Accuracy −1 step" modifier. Beyond maximum range, the attack is blocked (can be turned off in settings).

**Movement:** the token drag ruler is coloured blue (free 15 ft), green (Move), amber (Run) and red (beyond). In combat the colours keep a running total: dragging again in the same turn continues from the distance already moved (Foundry clears each token's movement record at the start of every turn).

**Movement label:** while you drag a token, the distance label next to it also names the action in the ruler's colour: **FREE MOVE** (up to 15 ft), **MOVE** (up to 15 ft plus Speed), **RUN** (up to 15 ft plus twice Speed) or **TOO FAR**. The number shown is the cost counted against Speed, so it includes difficult terrain and movement already made this turn. It uses a module-supplied label template (the same technique the pf2e system uses), so it can be switched off in the module settings, which restores Foundry's own label. Waypoints each get their own label.

**Ranged weapons at Close Range:** a ranged attack against a target within 15 ft adds a toggleable "Accuracy -1 step" modifier (the number of steps is a setting), unless the weapon has the Close trait or the attacker has the Point Blank Range talent.

**Difficult terrain:** regions marked Difficult in the system's Zone configuration (open the Region's configuration and use the Zone button in its header) halve Speed. Distance moved through them counts double on the movement colours. Flying creatures ignore it, and so do regions that already have Foundry's own Modify Movement Cost behaviour.

**Melee weapons** count as Close Range (5 ft / 15 ft). Beyond 5 ft the dialog adds "Melee −1 step"; beyond 15 ft the attack is blocked. A setting switches melee to adjacent-only (blocked beyond 5 ft).

Melee weapons with the Reach trait can attack anything in your Zone (about 15 ft): no range penalty up to 15 ft, blocked beyond that.

**Cleave, Spread and Blast:** attack cards for weapons with these traits get a button. Clicking it places the area automatically using the attack's target. Cleave is a 15-ft cone that starts at the attacker and points straight at the target. Spread is a 15-ft cone placed on the target, pointing away from the shooter, with the target in the middle of the cone. Blast is a 15-ft circle centred on the target, so it also catches the attacker if they are within 15 ft. Everything inside is targeted (Cleave only hits enemies). Then use the card's Apply buttons, which hit your current targets. Shift-click the button, or attack with no target, to place the area by hand instead. The cone width is a setting (default 90 degrees).
