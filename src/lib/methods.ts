/*
 * methods.ts — what the viewer actually computed, in the viewer (backlog3 1.5).
 *
 * Every non-trivial thing on screen is a modelling choice: the surface is a
 * blurred-atom envelope rather than a rolling-probe surface, secondary
 * structure may be a geometric guess rather than the deposition's own
 * assignment, bonds are a distance rule rather than chemistry, and the
 * hydration shell is a structural model rather than molecular dynamics. All of
 * that was documented in source comments — i.e. everywhere except the app.
 *
 * This is the registry those notes are read from. Each note has three parts,
 * because that is the order a reader needs them:
 *
 *   algorithm — what is computed
 *   params    — the values actually in force for what is on screen right now
 *   limits    — the reason not to trust it, stated by us rather than found later
 *
 * House style for the prose: the code is for specialists, the notes are not.
 * Anyone curious enough to open one should be able to follow it without a
 * computational background — so jargon gets defined the first time it appears
 * or replaced with an ordinary word, and every claim stays exactly as strong as
 * it was before it got easier to read. Plain does not mean vague.
 *
 * `params` here are the static ones. Anything that depends on the loaded
 * structure (grid spacing, water count, nominal temperature) is passed in by
 * the call site and appended — see MethodNote.tsx.
 */

export type MethodId = 'solvation' | 'surface' | 'density' | 'ss' | 'bonds' | 'element' | 'nucleic';

export interface MethodNote {
  title: string;
  /** One line, shown inline under the control this explains. */
  summary: string;
  algorithm: string[];
  params: string[];
  limits: string[];
}

export const METHODS: Record<MethodId, MethodNote> = {
  solvation: {
    title: 'Hydration-shell model',
    summary: 'A model of how water packs around the protein. It is not a molecular dynamics simulation.',
    algorithm: [
      'Water molecules are stand-ins: small spheres about the size of a real water, dropped into a box around the protein and pushed around by a physics engine — the sort that stops objects passing through each other — around sixty times a second. The protein is held frozen in the shape it was deposited in and never moves.',
      'Three things decide where the water ends up. First, nothing can overlap, which is what makes water pack against the surface at all. Second, the parts of the protein that attract water — backbone oxygens and nitrogens, and charged side chains — pull nearby waters in, most strongly at a separation of about 2.9 Å, which is roughly the length of a hydrogen bond. Charged groups pull harder than uncharged ones, and the pull has a direction, because water has a positive end and a negative end and turns to face accordingly. Third, waters attract each other, so the liquid holds together and molecules swap in and out of the layer instead of freezing in place.',
      'Everything is jostled randomly, harder at higher temperatures, because a hydration shell is defined by what survives being shaken. Turning the temperature up both shakes harder and weakens the attractions, so the layer thins out rather than merely becoming untidy.',
      'Waters are sorted continuously by how close they are to the protein: touching it is the first shell, a few ångströms further out is the second shell, and the rest is bulk — ordinary water that has not noticed the protein is there.',
      'Two measurements come out of this. The g(r) graph counts how crowded water is at each distance from an attracting atom, compared with how crowded it would be if water were spread out evenly: 1.0 means "no different from ordinary water", and a spike near 2.8 Å means water is stacking up at hydrogen-bonding distance. The dipole order number asks how well the first-shell waters are lined up the way the protein is pulling them — 1.0 is perfectly lined up, 0 is pointing every which way.',
    ],
    params: [
      'water size 1.4 Å · protein attraction reaches 7.0 Å · water–water attraction reaches 4.8 Å',
      'attraction strength, strongest first: negatively charged, positively charged, oxygen, nitrogen — with a slight push away from greasy surfaces',
      'attractions fade to about a seventh of full strength by 1200 K',
    ],
    limits: [
      'This is not molecular dynamics. There is no published chemistry behind it — none of the standard parameter sets a computational chemist would use — no bonds or angles being simulated, no electrical charges being calculated, and no real clock. Nothing here can give you an energy, a reaction rate, or how long a water stays put.',
      'The numbers are in the physics engine’s own units, not real-world ones. Only their size relative to the model’s 300 K reference point means anything, which is why the speed readout is shown as a multiple of that reference instead of as a real velocity.',
      'The temperature is nominal. It sets how hard things are shaken and how much the attractions weaken, relative to 300 K — roughly room temperature, and the only temperature this model was tuned at. Anything far from it is guesswork.',
      'The protein is rigid. In reality side chains shift to accommodate the water sitting on them; none of that happens here.',
      'What it is good for: seeing where water collects, how tightly it is held, which patches of the surface hold on to it, and how much of that survives heating. For anything more precise, check the g(r) graph against a real measured one first.',
    ],
  },

  surface: {
    title: 'Molecular surface',
    summary: 'Each atom is blurred into a soft ball and the skin is drawn where the blur reaches a set level.',
    algorithm: [
      'Every atom is treated as a fuzzy cloud, densest at its centre and fading outwards. How wide the cloud spreads depends on the element — a sulfur takes up more room than a nitrogen — plus a small allowance for the water that would sit against it.',
      'The clouds are added up at millions of sample points filling the box around the protein, and the surface is traced through every point where the total crosses a chosen level. A lone atom crosses that level right at its own edge, so single atoms come out the correct size; where atoms sit close together their clouds merge, which is what turns a heap of spheres into one continuous skin.',
      'Each patch of that skin is coloured by whichever atom contributed most of the density underneath it. That is what lets the surface follow whatever colour scheme is selected.',
      'The shape is worked out once per structure and kept, so switching colour scheme repaints it without rebuilding it.',
    ],
    params: ['water allowance 0.5 Å · blur width 1.5 · sample grid at most 128 points across'],
    limits: [
      'This is not the surface you get by rolling a water-sized ball over the protein, which is what most viewers draw. Blurring rounds off sharp features, so pockets look shallower than they are and narrow channels seal shut earlier than they should.',
      'The sample grid can only be so fine before it needs too much memory, so a large complex is measured more coarsely than a small protein. The spacing actually in use is shown above the control — detail finer than that is not real, it is the grid showing through.',
      'Hydrogen atoms are left out here, as they are everywhere else in this viewer.',
    ],
  },

  density: {
    title: 'Electron-density map',
    summary: 'The experimental evidence the model was built from, drawn as a contour you can set.',
    algorithm: [
      'X-ray crystallography does not photograph atoms. What it measures is a three-dimensional map of where the electrons are, and the deposited coordinates are somebody’s interpretation of that map. This overlay fetches the map itself, so you can see how well the model is supported by the data.',
      'The map arrives as a grid of measurements. A contour is drawn through every point at the level you choose — the same idea as a contour line on a hill map, but wrapped around a shape in three dimensions — and then lined up with the atoms so the two sit in the same place.',
      'Two maps are offered. The first shows the density as measured: the model should sit inside it. The second shows the difference between what was measured and what the model predicts, which is where the interesting problems live — a blob with no atom in it means something is missing, and an atom with no blob around it means something may not belong.',
      'The contour level is given in σ (sigma), a measure of how much this particular map varies from place to place. Contouring at 1.5σ means showing only the places where density is unusually high for this map — a way of saying "well above the background" that adjusts itself to each map.',
    ],
    params: ['grid and unit cell exactly as deposited · level measured against this map’s own variation'],
    limits: [
      'X-ray structures only, and only those the map server actually holds a map for. Cryo-EM structures and many older entries return nothing.',
      'Because σ is measured from this map, 1.5σ on one structure is not the same amount of density as 1.5σ on another. Levels are not comparable between entries.',
      'This is the deposited map, recomputed centrally — not your own re-refinement. It can show you whether the evidence supports a model. It cannot tell you the model is right.',
    ],
  },

  ss: {
    title: 'Secondary structure',
    summary: 'Where the helices and sheets are — taken from the file when it says, estimated from shape when it doesn’t.',
    algorithm: [
      'First choice is always the assignment already in the file. Whoever deposited the structure recorded which stretches of chain are helix and which are sheet, and the viewer uses that. Anything not covered by one of those stretches is drawn as coil.',
      'Some files carry no assignment at all — this is common for structures solved by NMR. In that case the viewer estimates it from the shape of the chain. Take the backbone carbon at the centre of each amino acid, look at the one before and the one after, and measure how sharply the chain bends there. A helix coils tightly and bends sharply; a sheet strand runs almost straight. Each position is sorted by that bend, then compared with its immediate neighbours so a single odd residue does not chop a helix in half.',
    ],
    params: ['helix bends to roughly 60° · sheet stays near 140° · smoothed across three neighbours'],
    limits: [
      'The estimate is not the standard method. The accepted way to assign secondary structure looks for the specific hydrogen bonds that hold a helix or a sheet together. This only looks at how the chain bends, which is a decent proxy and no more — and it never puts coil in the middle of a chain, so helices and sheets both come out longer than they really are.',
      'Even when the file does carry an assignment, that is the depositor’s judgement. The viewer displays it; it does not check it.',
      'Which of the two you are looking at is shown above. It is the single biggest difference between two structures that look equally authoritative on screen.',
    ],
  },

  bonds: {
    title: 'Which atoms are drawn joined',
    summary: 'Two atoms get a stick between them if they are close enough. Nothing here knows any chemistry.',
    algorithm: [
      'Any two atoms closer together than 2.0 Å are drawn joined. That is the entire rule. Hydrogens are skipped.',
      'Comparing every atom against every other atom would be far too slow for a large structure, so atoms are first sorted into a grid of small boxes and each one is only compared with its own box and the boxes touching it. Anything close enough to be joined has to be in a neighbouring box, so nothing is missed — it simply runs much faster.',
    ],
    params: ['joined below 2.0 Å · hydrogens skipped · every stick drawn the same'],
    limits: [
      'There is no chemistry in this at all: no knowledge of which elements bond to which, no double or triple bonds, no charges, and no reference list of what each amino acid or ligand is supposed to look like.',
      'Two consequences are visible on screen. Disulfide bridges — the links between two cysteines that staple a protein together — are about 2.05 Å long, just outside the cutoff, so they are not drawn. And any two atoms that happen to sit closer than 2.0 Å get a stick whether or not they are actually bonded.',
      'This matters most for ligands, where the connections are the whole point. Treat the sticks on a bound drug or cofactor as a rough sketch, not as its chemical formula.',
    ],
  },

  nucleic: {
    title: 'Nucleic-acid base planes and pairs',
    summary: 'Bases are fitted as flat polygons and paired by a distance-and-angle rule so the duplex can be drawn as a ladder.',
    algorithm: [
      'The viewer fits each base plane from its named ring atoms, using the centre and normal of that polygon for the slab and for the rung endpoints.',
      'Two bases are paired when their purine N1 or pyrimidine N3 atoms are within 3.5 Å and their plane normals are within 35° of antiparallel. Each base can keep only its closest available partner.',
      'A pair is labelled WC when its identities are A–T, A–U, or G–C; other geometrically compatible contacts are retained as other.',
    ],
    params: ['N1/N3 distance ≤ 3.5 Å · plane-normal agreement |dot| > 0.82 · one partner per base · 2.0 Å C1′ promotion rule'],
    limits: [
      'This is a geometric display heuristic, not DSSR-grade pairing. It does not detect Hoogsteen pairs, wobble pairs, or base triples.',
      'Incomplete coordinates, unusual base names, fraying, and tertiary contacts can change the count. The number shown is what this viewer found, not a deposited annotation.',
    ],
  },

  element: {
    title: 'How each atom’s element was decided',
    summary: 'Read from the file where it is stated, worked out from the atom’s name where it is missing.',
    algorithm: [
      'Structure files normally state the element for every atom outright, in a column of their own. Nearly every modern file does, and where it is there it is simply used.',
      'When it is missing, the element has to be worked out from the atom’s name. Strip off the numbering and take the letters at the front. A lower-case second letter marks a genuine two-letter element, as in "Fe" for iron, so it is kept; otherwise only the first letter counts.',
    ],
    params: ['stated element always preferred · name used only as a fallback'],
    limits: [
      'The fallback is genuinely ambiguous when a two-letter element is written in capitals. An atom called "FE" with no element stated comes out as fluorine rather than iron, and once that has happened nothing further along can tell the difference.',
      'The element decides how big an atom is drawn and how it contributes to the molecular surface, not just what colour it is — so a wrong guess changes the shape of things, not only their appearance.',
      'The number of atoms that needed the fallback in this structure is shown above. If it is zero, none of this applies to what you are looking at.',
    ],
  },
};
