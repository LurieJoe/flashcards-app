#!/usr/bin/env node
/**
 * build-tiers.mjs — generates matchdle/tiers.js for Matchdle.
 *
 * Matchdle builds each daily puzzle from 2 common, 2 medium, and 1 hard card.
 * Only the extremes are curated here; anything not listed is medium by default,
 * so the middle tier costs no maintenance.
 *
 * Run from the repo root:   node tools/build-tiers.mjs
 * Check without writing:    node tools/build-tiers.mjs --dry-run
 *
 * Edit the CURATED lists below, never matchdle/tiers.js — that file is generated.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const repoRoot = process.argv.find(a => a.startsWith('--root='))?.slice(7) ?? '.';
const dryRun = process.argv.includes('--dry-run');
const GENERATORS = resolve(repoRoot, 'app/generators.js');
const OUT = resolve(repoRoot, 'matchdle/tiers.js');

/* ------------------------------------------------------------------ *
 * Curated tiers. Each deck is tiered on the FACT being tested, not on
 * how famous the country or state is. Canada is the most recognizable
 * country on earth and Ottawa is one of the hardest capitals, so it is
 * common in `flags` and hard in `worldCapitals`.
 * ------------------------------------------------------------------ */

const CURATED = {
  // WORLD_FLAGS — keyed by country name. Is the flag itself recognizable?
  flags: {
    common: [
      'United States', 'Canada', 'Mexico', 'Brazil', 'Argentina',
      'United Kingdom', 'Ireland', 'France', 'Germany', 'Italy', 'Spain',
      'Portugal', 'Netherlands', 'Switzerland', 'Sweden', 'Norway', 'Denmark',
      'Finland', 'Greece', 'Poland', 'Russia', 'Ukraine', 'Türkiye', 'Israel',
      'Egypt', 'South Africa', 'Nigeria', 'Kenya', 'India', 'China', 'Japan',
      'South Korea', 'Australia', 'New Zealand', 'Jamaica', 'Cuba',
    ],
    hard: [
      'Andorra', 'San Marino', 'Liechtenstein', 'Monaco', 'Malta', 'Moldova',
      'North Macedonia', 'Montenegro', 'Slovenia', 'Slovakia', 'Estonia',
      'Latvia', 'Kyrgyzstan', 'Tajikistan', 'Turkmenistan', 'Bhutan',
      'Brunei', 'Timor-Leste', 'Vanuatu', 'Tuvalu', 'Nauru', 'Kiribati',
      'Palau', 'Marshall Islands', 'Micronesia', 'Solomon Islands', 'Samoa',
      'Tonga', 'Comoros', 'Seychelles', 'Djibouti', 'Eritrea', 'Burundi',
      'Benin', 'Togo', 'Burkina Faso', 'Guinea-Bissau', 'Gabon', 'Chad',
      'Niger', 'Mauritania', 'Lesotho', 'Eswatini', 'Suriname', 'Guyana',
      'Belize', 'Dominica', 'Grenada', 'Saint Kitts and Nevis', 'Saint Lucia',
      'Saint Vincent and the Grenadines', 'Antigua and Barbuda',
    ],
  },

  // WORLD_CAPITALS — keyed by country name. Is the CAPITAL known?
  // The traps live here: famous country, obscure or misremembered capital.
  worldCapitals: {
    common: [
      'France', 'Japan', 'Russia', 'China', 'United Kingdom', 'Italy',
      'Egypt', 'Germany', 'Spain', 'Greece', 'Mexico', 'India', 'Cuba',
    ],
    hard: [
      'Canada', 'Australia', 'Brazil', 'Türkiye', 'Switzerland', 'Nigeria',
      'South Africa', 'Kazakhstan', 'Morocco', 'Pakistan', 'New Zealand',
      'Malaysia', 'Ethiopia', 'Bangladesh', 'Ghana', 'Cambodia',
    ],
  },

  // US_CAPITALS — keyed by state name. Common when the capital is also the
  // state's dominant city; hard when the famous city is NOT the capital.
  usCapitals: {
    common: [
      'Arizona', 'Colorado', 'Georgia', 'Hawaii', 'Indiana', 'Massachusetts',
      'Oklahoma', 'Tennessee', 'Utah', 'Rhode Island', 'Ohio', 'Texas',
    ],
    hard: [
      'South Dakota', 'North Dakota', 'Vermont', 'Maine', 'New Hampshire',
      'Delaware', 'Maryland', 'West Virginia', 'Kentucky', 'Missouri',
      'Montana', 'Nevada', 'Oregon', 'Washington', 'Alaska', 'New Jersey',
      'Pennsylvania', 'Michigan', 'South Carolina', 'Mississippi',
      'Nebraska', 'Wyoming', 'Connecticut', 'Florida',
    ],
  },

  // US_STATES — keyed by state name. Abbreviations: the hard ones are the
  // confusable clusters (MS/MO/MN/MT, AL/AK/AR/AZ, NE/NV/NH/NM, IA/ID/IN).
  usStates: {
    common: [
      'California', 'Texas', 'New York', 'Florida', 'Ohio',
      'Georgia', 'Hawaii', 'Illinois', 'Virginia',
      'North Carolina', 'Washington',
    ],
    hard: [
      'Mississippi', 'Missouri', 'Minnesota', 'Montana', 'Maine', 'Maryland',
      'Alaska', 'Arkansas', 'Arizona', 'Nebraska', 'Nevada',
      'New Hampshire', 'New Mexico', 'Iowa', 'Idaho', 'Kansas', 'Kentucky',
      // added so the w/c/o/s/v clusters have a hard card to pair with
      'Wyoming', 'Connecticut', 'Oregon', 'South Dakota', 'Vermont',
    ],
  },

  /* ---- Continents, oceans and landforms ----
   * A short clue against the term. The continents place themselves; the work
   * is in the landform vocabulary, where isthmus, strait and peninsula all
   * describe narrow things between larger things. */
  continents: {
    common: ['Asia', 'Africa', 'Europe', 'North America', 'South America',
      'Australia', 'Antarctica', 'Pacific Ocean', 'Atlantic Ocean', 'Mountain',
      'Valley', 'Glacier', 'Bay'],
    hard: ['Isthmus', 'Estuary', 'Basin', 'Cape', 'Fjord', 'Tributary',
      'Archipelago', 'Plateau', 'Southern Ocean', 'Black Sea', 'Reef'],
  },

  /* ---- Ancient civilizations ----
   * Civilization to modern country. Egypt, Greece and Rome place themselves;
   * the work is in the ones people have heard of but cannot site. Note that
   * families here must pair cards with DIFFERENT answers -- four of these sat
   * in Iraq, and two tiles reading Iraq can never share a board. */
  civilizations: {
    common: ['Ancient Egypt', 'Ancient Greece', 'Roman Empire', 'Roman Republic',
      'Aztec Empire', 'Inca Empire', 'Shang dynasty', 'Mesopotamia', 'Babylon',
      'Great Zimbabwe', 'Mali Empire'],
    hard: ['Hittites', 'Minoans', 'Etruscans', 'Kingdom of Kush', 'Gupta Empire',
      'Toltec', 'Zapotec', 'Moche', 'Nazca', 'Cahokia', 'J\u014dmon', 'Srivijaya'],
  },

  /* ---- World landmarks ----
   * Landmark to country. Tier the pairing: everyone puts the Eiffel Tower in
   * France, and the hard ones are the places people have heard of but
   * routinely misplace -- Petra, Borobudur, the moai. */
  landmarks: {
    common: ['Eiffel Tower', 'Great Wall of China', 'Colosseum', 'Taj Mahal',
      'Statue of Liberty', 'Pyramids of Giza', 'Big Ben', 'Sydney Opera House',
      'Christ the Redeemer', 'Golden Gate Bridge', 'Mount Rushmore', 'Stonehenge'],
    hard: ['Petra', 'Angkor Wat', 'Borobudur', 'Moai of Easter Island',
      'Nazca Lines', 'Milford Sound', 'Mont-Saint-Michel', 'Himeji Castle',
      'Table Mountain', 'Cliffs of Moher', 'Hagia Sophia', 'Alhambra',
      /* The Sphinx sits beside the pyramids and Petronas carries Kuala
       * Lumpur in its reputation, so both are medium -- and each was the
       * only medium its family could have had. Neuschwanstein is hard: it
       * is the castle people place in Austria or Switzerland. */
      'Neuschwanstein Castle', 'Chich\u00e9n Itz\u00e1', 'Terracotta Army'],
  },

  /* ---- US presidents ----
   * The card is an ordinal against a name and a term: "#26" -> "Theodore
   * Roosevelt (1901-1909)". The years on the answer tile are what make it
   * solvable by reasoning rather than rote -- you place Lincoln by the Civil
   * War and FDR by the Second World War, then order the rest around them.
   *
   * Tier the pairing, not the fame. Both Bushes are household names and
   * neither is hard to recognize; telling #41 from #43 is hard, so the one
   * that has to be told apart is tagged hard. The same goes for the
   * Roosevelts, the Adamses, the Harrisons and the Johnsons. */
  usPresidents: {
    common: ['George Washington', 'Thomas Jefferson', 'Abraham Lincoln',
      'John F. Kennedy', 'Ronald Reagan', 'Bill Clinton', 'Barack Obama',
      'Donald Trump', 'Joe Biden'],
    hard: ['John Quincy Adams', 'James Monroe', 'Martin Van Buren', 'John Tyler',
      'Millard Fillmore', 'Franklin Pierce', 'Andrew Johnson',
      'Rutherford B. Hayes', 'Chester A. Arthur', 'Benjamin Harrison',
      'Theodore Roosevelt', 'Warren G. Harding', 'Calvin Coolidge',
      'Gerald Ford', 'George H. W. Bush'],
  },

  /* ---- Language decks ----
   * All seven share one English key list (SPANISH's first column); the flat
   * decks are index-aligned to it by translatedCards(). Tiering is per
   * language, because "one" is common in Spanish and hard in Mandarin.
   *
   * These need no confusability families: a word you don't know gives you
   * nothing to narrow with, so any two unknowns already compete. Families
   * matter where partial knowledge narrows the field, as with flags. */

  /* ---- Chemical elements ----
   * The task is name -> SYMBOL, not "have you heard of this element". Most
   * symbols are just the first letters, so Praseodymium -> Pr is derivable
   * even though the name is obscure. Difficulty lives where the symbol can't
   * be derived: the Latin-derived ones, and the letter clusters where several
   * elements compete for the same opening letters. Same shape as the state
   * abbreviations. */
  filmsDirectors: {
    /* Tier the pairing, not the film's fame. Everyone has seen Psycho and can
     * name Hitchcock; plenty have heard of Tokyo Story and could not name Ozu. */
    common: ['Jaws', 'Psycho', 'The Godfather', 'Goodfellas', 'Pulp Fiction',
      'Titanic', 'Star Wars', 'Back to the Future', 'Inception', 'Parasite',
      'Spirited Away', 'Alien', 'Do the Right Thing', 'The Shining', 'Fargo'],
    hard: ['The Night of the Hunter', 'Synecdoche, New York', 'Burning',
      'Suspiria', 'The Deer Hunter', 'City of God',
      'Tokyo Story', 'Ugetsu', 'Stalker',
      'The Passion of Joan of Arc', 'Pather Panchali', 'Black Girl',
      'Close-Up', 'Yi Yi', 'In the Mood for Love',
      'L\u2019Avventura', 'Rome, Open City', 'The Leopard',
      'The Rules of the Game', 'Wings of Desire', 'Ali: Fear Eats the Soul', 'Cl\u00e9o from 5 to 7', 'Daisies',
      'Come and See', 'The Cabinet of Dr. Caligari', 'Touki Bouki',
      'The Battle of Algiers', 'Au Hasard Balthazar', 'The Red Shoes',
      'Man with a Movie Camera', 'Last Year at Marienbad',
      'Breaking the Waves'],
  },
  booksAuthors: {
    /* Tier the PAIRING, not the book's fame. "Dracula -> Stoker" is general
     * knowledge; "Their Eyes Were Watching God" is a famous novel whose author
     * most people cannot name, so it is hard. Anything untagged is medium. */
    common: ['Dracula', 'Frankenstein', '1984', 'The Hobbit', 'Moby-Dick',
      'Pride and Prejudice', 'Oliver Twist', 'The Raven', 'Little Women',
      'Treasure Island', 'The Jungle Book', 'Peter Pan', 'Robinson Crusoe',
      'The Odyssey', 'Romeo and Juliet', 'Don Quixote', 'The Great Gatsby',
      'To Kill a Mockingbird', 'The Old Man and the Sea', 'Brave New World',
      'The Catcher in the Rye', 'Lord of the Flies', 'The Grapes of Wrath',
      'Fahrenheit 451', 'Inferno',
      'Pippi Longstocking', 'All Quiet on the Western Front'],
    hard: ['The Magic Mountain', 'The Leopard', 'Dream of the Red Chamber',
      'Gitanjali', 'Palace Walk', 'Hunger', 'Disgrace', 'The Cherry Orchard',
      'The God of Small Things', 'King Solomon\u2019s Mines', 'We', 'Naked Lunch', 'Nausea', 'The Second Sex', 'Swann\u2019s Way', 'Dead Souls',
      'Fathers and Sons', 'Their Eyes Were Watching God',
      'Go Tell It on the Mountain', 'Native Son', 'The House of the Spirits',
      'Ficciones', 'Hopscotch', 'Snow Country', 'Kokoro', 'The Tale of Genji',
      'Germinal', 'The Red and the Black', 'P\u00e8re Goriot',
      'The Castle of Otranto', 'Antigone', 'Medea', 'Middlemarch',
      'Tess of the d\u2019Urbervilles', 'Heart of Darkness',
      'The Sound and the Fury', 'Mrs Dalloway'],
  },
  elements: {
    common: ['Hydrogen', 'Helium', 'Lithium', 'Beryllium', 'Boron', 'Carbon',
      'Nitrogen', 'Oxygen', 'Fluorine', 'Aluminium', 'Argon', 'Calcium',
      'Titanium', 'Vanadium', 'Zinc', 'Uranium', 'Radium', 'Radon', 'Krypton',
      'Xenon', 'Iodine', 'Bromine', 'Arsenic', 'Barium', 'Bismuth', 'Thorium',
      'Gallium', 'Germanium', 'Indium', 'Tellurium', 'Hafnium', 'Tantalum',
      'Rhenium', 'Osmium', 'Iridium', 'Thallium', 'Zirconium', 'Yttrium',
      'Lanthanum', 'Actinium', 'Erbium', 'Europium', 'Terbium', 'Holmium',
      'Dysprosium', 'Lutetium', 'Gadolinium', 'Ytterbium', 'Thulium',
      'Technetium', 'Ruthenium', 'Rhodium', 'Rubidium', 'Francium',
      'Berkelium', 'Einsteinium', 'Fermium', 'Lawrencium', 'Dubnium',
      'Bohrium', 'Hassium', 'Flerovium', 'Livermorium', 'Tennessine',
      'Oganesson', 'Roentgenium', 'Darmstadtium', 'Rutherfordium'],
    hard: ['Sodium', 'Potassium', 'Iron', 'Copper', 'Silver', 'Gold', 'Tin',
      'Antimony', 'Tungsten', 'Lead', 'Mercury'],
  },

  spanish: {
    common: ['one', 'two', 'three', 'dog', 'cat', 'house', 'water', 'friend',
      'love', 'sun', 'red', 'hello', 'goodbye', 'please', 'thank you', 'yes',
      'no', 'big', 'man', 'woman'],
    hard: ['book', 'school', 'country', 'today', 'tomorrow', 'sad', 'happy',
      'cold', 'yellow'],
  },
  french: {
    common: ['one', 'two', 'three', 'hello', 'goodbye', 'thank you', 'yes',
      'no', 'please', 'cat', 'dog', 'house', 'water', 'friend', 'love', 'sun',
      'red', 'big', 'small'],
    hard: ['book', 'school', 'country', 'today', 'tomorrow', 'happy',
      'cold', 'yellow', 'green', 'boy', 'girl', 'moon'],
  },
  portuguese: {
    // 'thank you' is ineligible here -- the card carries both gendered forms
    // and overflows the tile -- so it is tiered in neither list.
    common: ['one', 'two', 'three', 'yes', 'no', 'house', 'water', 'friend',
      'love', 'sun', 'hello'],
    hard: ['book', 'school', 'country', 'today', 'tomorrow', 'happy', 'sad',
      'cold', 'hot', 'yellow', 'green', 'blue', 'boy', 'girl', 'city', 'car',
      'moon', 'night'],
  },
  german: {
    common: ['one', 'two', 'three', 'hello', 'thank you', 'yes', 'no', 'house',
      'water', 'man', 'woman', 'cat', 'dog'],
    hard: ['book', 'school', 'country', 'today', 'tomorrow', 'happy', 'sad',
      'cold', 'hot', 'yellow', 'green', 'blue', 'boy', 'girl', 'city', 'car',
      'moon', 'night', 'food', 'please', 'goodbye'],
  },
  italian: {
    common: ['one', 'two', 'three', 'hello', 'goodbye', 'thank you', 'yes',
      'no', 'house', 'water', 'friend', 'love', 'sun', 'red', 'big', 'please'],
    hard: ['book', 'school', 'country', 'today', 'tomorrow', 'happy', 'sad',
      'cold', 'yellow', 'green', 'boy', 'girl', 'city', 'car', 'moon'],
  },
  japanese: {
    // Almost everything is hard for a non-speaker; the commons are the words
    // that reached English through film, food, and games.
    common: ['hello', 'thank you', 'goodbye', 'yes', 'cat', 'dog'],
    hard: ['book', 'school', 'country', 'today', 'tomorrow', 'happy', 'sad',
      'cold', 'hot', 'yellow', 'green', 'blue', 'black', 'white', 'boy',
      'girl', 'city', 'car', 'moon', 'night', 'big', 'small', 'please',
      'seven', 'eight', 'nine', 'ten'],
  },
  mandarin: {
    common: ['hello', 'thank you', 'yes', 'no'],
    hard: ['book', 'school', 'country', 'today', 'tomorrow', 'happy', 'sad',
      'cold', 'hot', 'yellow', 'green', 'blue', 'black', 'white', 'boy',
      'girl', 'city', 'car', 'moon', 'night', 'big', 'small', 'please',
      'seven', 'eight', 'nine', 'ten', 'friend', 'love', 'food'],
  },
};

/* ------------------------------------------------------------------ *
 * Confusability families (flags). Difficulty in a matching puzzle is a
 * property of the SET: an unknown card surrounded by certainties is free
 * by elimination. Two cards only compete if a player could mistake one
 * for the other, which for flags is a VISUAL question, not a geographic
 * one -- Chad and Romania compete, Chad and Niger do not.
 *
 * A flag may belong to several families. A flag in none is "distinctive":
 * it competes with nothing and always makes a safe anchor.
 *
 * Puzzle construction: 3 anchors + 2 contenders. Contenders must share at
 * least one family; anchors must be pairwise family-disjoint.
 * ------------------------------------------------------------------ */

const FAMILIES = {
  flags: {
  'nordic-cross': ['Denmark', 'Sweden', 'Norway', 'Finland', 'Iceland'],
  'pan-arab': ['Egypt', 'Iraq', 'Syria', 'Yemen', 'Sudan', 'Jordan', 'Kuwait',
    'United Arab Emirates', 'Palestine'],
  'pan-african': ['Ghana', 'Ethiopia', 'Benin', 'Burkina Faso', 'Guinea-Bissau',
    'Zimbabwe', 'Cameroon', 'Senegal', 'Mali', 'Guinea', 'Togo',
    'São Tomé and Príncipe', 'Republic of the Congo'],
  'red-yellow-green-vertical': ['Mali', 'Senegal', 'Guinea', 'Cameroon'],
  'blue-yellow-red-vertical': ['Chad', 'Romania', 'Moldova', 'Andorra'],
  'green-white-orange': ['Ireland', 'Côte d’Ivoire', 'Niger', 'India'],
  'pan-slavic': ['Russia', 'Slovakia', 'Slovenia', 'Serbia', 'Croatia', 'Czechia'],
  'low-countries': ['Netherlands', 'Luxembourg'],
  'star-and-crescent': ['Türkiye', 'Tunisia', 'Pakistan', 'Azerbaijan', 'Algeria',
    'Mauritania', 'Comoros', 'Maldives', 'Turkmenistan', 'Uzbekistan'],
  'red-disc': ['Japan', 'Bangladesh', 'Laos', 'Palau'],
  'union-jack-canton': ['Australia', 'New Zealand', 'Fiji', 'Tuvalu'],
  'southern-cross': ['Australia', 'New Zealand', 'Papua New Guinea', 'Samoa', 'Brazil'],
  'central-american': ['El Salvador', 'Nicaragua', 'Honduras', 'Guatemala',
    'Costa Rica', 'Argentina', 'Uruguay'],
  'gran-colombia': ['Colombia', 'Ecuador', 'Venezuela'],
  'red-white-red': ['Austria', 'Latvia', 'Lebanon', 'Peru', 'Canada'],
  'green-white-red': ['Italy', 'Mexico', 'Iran', 'Hungary', 'Bulgaria', 'Tajikistan'],
  'pacific-blue': ['Micronesia', 'Marshall Islands', 'Nauru', 'Kiribati',
    'Solomon Islands'],
  'diagonal-band': ['Tanzania', 'Democratic Republic of the Congo', 'Namibia',
    'Trinidad and Tobago', 'Republic of the Congo', 'Brunei', 'Guyana',
    'Saint Kitts and Nevis', 'Bhutan'],
  'hoist-triangle': ['Philippines', 'Sudan', 'Jordan', 'Kuwait', 'South Sudan',
    'Djibouti', 'Mozambique', 'Zimbabwe', 'Bahamas', 'Guyana',
    'Equatorial Guinea', 'Eritrea', 'Vanuatu', 'Czechia', 'Comoros'],
  },

  /* World capitals compete by region: Accra, Abuja, and Addis Ababa are
   * substitutable for each other; Accra and Oslo are not. */
  worldCapitals: {
    'western-europe': ['France', 'Germany', 'Italy', 'Spain', 'Portugal',
      'Netherlands', 'Belgium', 'Switzerland', 'Austria', 'Ireland', 'United Kingdom'],
    'nordic': ['Sweden', 'Norway', 'Denmark', 'Finland', 'Iceland'],
    'eastern-europe': ['Russia', 'Poland', 'Ukraine', 'Czechia', 'Hungary', 'Greece', 'Türkiye'],
    'east-asia': ['Japan', 'China', 'South Korea', 'North Korea'],
    'southeast-asia': ['Thailand', 'Vietnam', 'Indonesia', 'Philippines', 'Malaysia', 'Cambodia'],
    'south-asia': ['India', 'Pakistan', 'Bangladesh'],
    'middle-east-central-asia': ['Saudi Arabia', 'Iran', 'Iraq', 'Kazakhstan'],
    'north-africa': ['Egypt', 'Morocco'],
    'sub-saharan-africa': ['South Africa', 'Kenya', 'Nigeria', 'Ghana', 'Ethiopia'],
    'north-america': ['Canada', 'Mexico', 'United States', 'Cuba'],
    'south-america': ['Brazil', 'Argentina', 'Chile', 'Peru', 'Colombia'],
    'oceania': ['Australia', 'New Zealand'],
  },

  usCapitals: {
    'new-england': ['Maine', 'New Hampshire', 'Vermont', 'Massachusetts', 'Rhode Island', 'Connecticut'],
    'mid-atlantic': ['New York', 'New Jersey', 'Pennsylvania', 'Delaware', 'Maryland'],
    'southeast': ['Virginia', 'West Virginia', 'North Carolina', 'South Carolina',
      'Georgia', 'Florida', 'Kentucky', 'Tennessee', 'Alabama', 'Mississippi'],
    'midwest': ['Ohio', 'Indiana', 'Illinois', 'Michigan', 'Wisconsin', 'Minnesota', 'Iowa', 'Missouri'],
    'plains': ['North Dakota', 'South Dakota', 'Nebraska', 'Kansas'],
    'south-central': ['Arkansas', 'Louisiana', 'Oklahoma', 'Texas'],
    'mountain': ['Montana', 'Idaho', 'Wyoming', 'Colorado', 'Utah', 'Nevada', 'Arizona', 'New Mexico'],
    'pacific': ['Washington', 'Oregon', 'California', 'Alaska', 'Hawaii'],
  },

  /* Abbreviations compete by first letter, not geography: MS/MO/MN/MT is the
   * trap, and Maine sits in it while its neighbors do not. */
  usStates: {
    'm-cluster': ['Maine', 'Maryland', 'Michigan', 'Minnesota', 'Mississippi', 'Missouri', 'Montana'],
    'a-cluster': ['Alabama', 'Alaska', 'Arizona', 'Arkansas'],
    'n-cluster': ['Nebraska', 'Nevada', 'New Hampshire', 'New Jersey', 'New Mexico',
      'New York', 'North Carolina', 'North Dakota'],
    'i-cluster': ['Idaho', 'Illinois', 'Indiana', 'Iowa'],
    'w-cluster': ['Washington', 'West Virginia', 'Wisconsin', 'Wyoming'],
    'c-cluster': ['California', 'Colorado', 'Connecticut'],
    'o-cluster': ['Ohio', 'Oklahoma', 'Oregon'],
    's-cluster': ['South Carolina', 'South Dakota'],
    'v-cluster': ['Vermont', 'Virginia'],
  },

  /* The landform words are the whole point of this deck: a player who knows
   * roughly what is being described still has to pick the right word for it. */
  continents: {
    'narrow-things': ['Isthmus', 'Strait', 'Peninsula', 'Cape'],
    'low-ground': ['Valley', 'Basin', 'Canyon', 'Plain'],
    'river-mouths': ['Delta', 'Estuary', 'Tributary'],
    'coastal-water': ['Gulf', 'Bay', 'Fjord', 'Reef'],
    'island-and-ice': ['Archipelago', 'Glacier', 'Dune', 'Plateau'],
    'oceans': ['Southern Ocean', 'Arctic Ocean', 'Indian Ocean', 'Pacific Ocean'],
    'seas': ['Black Sea', 'Red Sea', 'Caribbean Sea', 'Mediterranean Sea'],
  },

  /* Each pair here has to answer a different country, or conflictFree throws
   * the board out before difficulty ever comes into it. */
  civilizations: {
    'near-east': ['Hittites', 'Phoenicians', 'Assyria'],
    'mediterranean-bronze-age': ['Minoans', 'Etruscans', 'Phoenicians'],
    'nile-and-horn': ['Kingdom of Kush', 'Kingdom of Aksum', 'Carthage'],
    'south-asia': ['Gupta Empire', 'Indus Valley Civilization', 'Maurya Empire'],
    'mesoamerica': ['Toltec', 'Zapotec', 'Olmec', 'Maya civilization'],
    'pre-columbian-americas': ['Moche', 'Nazca', 'Cahokia', 'Ancestral Puebloans',
      'Maya civilization'],
    'maritime-asia': ['J\u014dmon', 'Srivijaya', 'Khmer Empire'],
  },

  /* Landmarks compete by region: a player who knows a site is "somewhere in
   * South-East Asia" still has to choose between Cambodia and Indonesia.
   *
   * No Italian group and no tall-towers group. Every Italian landmark here is
   * one almost nobody misplaces, and the towers are spread across continents,
   * so neither could hold a hard card without pretending one was harder than
   * it is. Those cards still play as anchors; they just never contend. */
  landmarks: {
    'ancient-americas': ['Machu Picchu', 'Chich\u00e9n Itz\u00e1', 'Nazca Lines', 'Moai of Easter Island'],
    'ancient-near-east': ['Pyramids of Giza', 'Great Sphinx', 'Petra'],
    'east-asia': ['Great Wall of China', 'Forbidden City', 'Terracotta Army',
      'Mount Fuji', 'Himeji Castle'],
    'south-east-asia': ['Angkor Wat', 'Borobudur', 'Petronas Towers'],
    'france': ['Eiffel Tower', 'Louvre', 'Mont-Saint-Michel'],
    'british-isles': ['Big Ben', 'Tower Bridge', 'Stonehenge', 'Cliffs of Moher'],
    'iberia': ['Alhambra', 'Sagrada Fam\u00edlia'],
    'germany': ['Neuschwanstein Castle', 'Brandenburg Gate'],
    'eastern-mediterranean': ['Hagia Sophia', 'St. Basil\u2019s Cathedral', 'Acropolis of Athens'],
    'southern-hemisphere': ['Sydney Opera House', 'Uluru', 'Milford Sound',
      'Table Mountain', 'Christ the Redeemer'],
  },

  /* Two ways a president competes with another: sharing a surname, or
   * sitting in the same stretch of years. Both are real -- a player who has
   * placed the Civil War still has to choose between Hayes, Garfield and
   * Arthur. Every family carries at least one hard card and one medium. */
  usPresidents: {
    'adams': ['John Adams', 'John Quincy Adams'],
    'harrison': ['William Henry Harrison', 'Benjamin Harrison'],
    'johnson': ['Andrew Johnson', 'Lyndon B. Johnson'],
    'roosevelt': ['Theodore Roosevelt', 'Franklin D. Roosevelt'],
    'bush': ['George H. W. Bush', 'George W. Bush'],
    'early-republic': ['James Madison', 'James Monroe'],
    'jacksonian': ['Martin Van Buren', 'John Tyler', 'James K. Polk', 'Zachary Taylor'],
    'antebellum': ['Millard Fillmore', 'Franklin Pierce', 'James Buchanan'],
    'reconstruction': ['Andrew Johnson', 'Ulysses S. Grant'],
    'gilded-age': ['Rutherford B. Hayes', 'James A. Garfield', 'Chester A. Arthur',
      'Grover Cleveland', 'William McKinley', 'Benjamin Harrison'],
    'progressive-era': ['Theodore Roosevelt', 'William Howard Taft', 'Woodrow Wilson'],
    'roaring-twenties': ['Warren G. Harding', 'Calvin Coolidge', 'Herbert Hoover'],
    'seventies': ['Gerald Ford', 'Richard Nixon', 'Jimmy Carter'],
  },

  /* Hard cards are the symbols you cannot derive; the clusters are where
   * several elements compete for the same opening letters. */
  filmsDirectors: {
    'new-hollywood': ['The Godfather', 'Goodfellas', 'Chinatown',
      'The Deer Hunter', 'The Shining'],
    'classic-hollywood': ['Casablanca', 'It\u2019s a Wonderful Life',
      'The Searchers', 'Citizen Kane', 'The Night of the Hunter'],
    'modern-auteur': ['Pulp Fiction', 'Se7en', 'There Will Be Blood',
      'The Grand Budapest Hotel', 'Blue Velvet', 'Synecdoche, New York',
      'Lost in Translation'],
    'italian-neorealism': ['The Bicycle Thieves', 'Rome, Open City',
      'The Leopard'],
    'italian-arthouse': ['8\u00bd', 'L\u2019Avventura', 'Cinema Paradiso',
      'Life Is Beautiful'],
    'french-new-wave': ['Breathless', 'The 400 Blows', 'Cl\u00e9o from 5 to 7',
      'Last Year at Marienbad'],
    'french-classic': ['The Rules of the Game', 'Au Hasard Balthazar',
      'Belle de Jour'],
    'japanese-golden-age': ['Rashomon', 'Tokyo Story', 'Ugetsu'],
    'german-expressionist': ['Metropolis', 'Nosferatu',
      'The Cabinet of Dr. Caligari'],
    'new-german-cinema': ['Wings of Desire', 'Aguirre, the Wrath of God',
      'Ali: Fear Eats the Soul'],
    'soviet': ['Battleship Potemkin', 'Stalker', 'Come and See',
      'Man with a Movie Camera'],
    'nordic': ['The Seventh Seal', 'The Passion of Joan of Arc',
      'Breaking the Waves'],
    'korean': ['Parasite', 'Oldboy', 'Burning'],
    'east-asian-arthouse': ['In the Mood for Love', 'Yi Yi',
      'Raise the Red Lantern', 'Crouching Tiger, Hidden Dragon'],
    'iranian': ['Close-Up', 'A Separation'],
    'african': ['Black Girl', 'Touki Bouki', 'Tsotsi'],
    'latin-american': ['Pan\u2019s Labyrinth', 'Roma', 'Amores Perros',
      'City of God'],
    'horror': ['Halloween', 'Night of the Living Dead', 'Psycho', 'Suspiria'],
    'british': ['Lawrence of Arabia', 'The Red Shoes', 'The Third Man',
      'Trainspotting'],
  },
  booksAuthors: {
    /* A family is a set of DIFFERENT authors a half-knower would swap for one
     * another -- same era, same milieu. Not "same author", which could never
     * share a puzzle anyway: conflictFree() already bars two cards with the
     * same answer. */
    'russian-novel': ['Crime and Punishment', 'Anna Karenina', 'Dead Souls',
      'Fathers and Sons', 'The Master and Margarita', 'The Cherry Orchard'],
    'french-existential': ['The Stranger', 'Nausea', 'The Second Sex'],
    'french-realist': ['Madame Bovary', 'Germinal', 'The Red and the Black',
      'P\u00e8re Goriot', 'Les Mis\u00e9rables', 'The Count of Monte Cristo'],
    'modernist': ['Ulysses', 'Mrs Dalloway', 'Swann\u2019s Way',
      'The Sound and the Fury', 'The Metamorphosis'],
    'black-american': ['Beloved', 'Invisible Man', 'Their Eyes Were Watching God',
      'Go Tell It on the Mountain', 'Native Son'],
    'latin-american': ['One Hundred Years of Solitude', 'The House of the Spirits',
      'Ficciones', 'Hopscotch'],
    'victorian': ['Oliver Twist', 'Middlemarch', 'Tess of the d\u2019Urbervilles',
      'The Picture of Dorian Gray'],
    'nineteenth-c-women': ['Pride and Prejudice', 'Jane Eyre',
      'Wuthering Heights', 'Middlemarch'],
    'gothic': ['Dracula', 'Frankenstein', 'The Raven', 'The Castle of Otranto',
      'The Picture of Dorian Gray'],
    'dystopia': ['1984', 'Brave New World', 'Fahrenheit 451',
      'The Handmaid\u2019s Tale', 'We'],
    'postwar-american': ['Catch-22', 'Slaughterhouse-Five', 'On the Road',
      'The Catcher in the Rye', 'Naked Lunch'],
    'japanese': ['Snow Country', 'Kokoro', 'The Tale of Genji',
      'Norwegian Wood'],
    'classical': ['The Odyssey', 'Antigone', 'Medea', 'The Aeneid'],
    'german-language': ['Faust', 'Siddhartha', 'The Magic Mountain',
      'All Quiet on the Western Front', 'The Metamorphosis'],
    'italian': ['Inferno', 'The Name of the Rose', 'The Leopard'],
    'chinese-classic': ['Journey to the West', 'Dream of the Red Chamber'],
    'south-asian': ['Midnight\u2019s Children', 'The God of Small Things',
      'Gitanjali'],
    'african': ['Things Fall Apart', 'Half of a Yellow Sun', 'Disgrace'],
    'nordic': ['A Doll\u2019s House', 'Pippi Longstocking', 'Hunger'],
    'adventure-boys-own': ['Treasure Island', 'The Jungle Book', 'Peter Pan',
      'Robinson Crusoe', 'Gulliver\u2019s Travels', 'King Solomon\u2019s Mines'],
  },
  elements: {
    'latin-symbols': ['Sodium', 'Potassium', 'Iron', 'Copper', 'Silver',
      'Gold', 'Tin', 'Antimony', 'Tungsten', 'Lead', 'Mercury'],
    'c-cluster': ['Carbon', 'Calcium', 'Chlorine', 'Chromium', 'Cobalt',
      'Copper', 'Cadmium', 'Cerium', 'Cesium', 'Curium', 'Californium',
      'Copernicium'],
    'm-cluster': ['Magnesium', 'Manganese', 'Molybdenum', 'Mercury',
      'Mendelevium', 'Meitnerium', 'Moscovium'],
    'p-cluster': ['Phosphorus', 'Potassium', 'Palladium', 'Platinum', 'Lead',
      'Polonium', 'Praseodymium', 'Promethium', 'Protactinium', 'Plutonium'],
    's-cluster': ['Sulfur', 'Silicon', 'Scandium', 'Selenium', 'Strontium',
      'Silver', 'Tin', 'Antimony', 'Samarium', 'Seaborgium'],
    'n-cluster': ['Nitrogen', 'Neon', 'Sodium', 'Nickel', 'Niobium',
      'Neodymium', 'Neptunium', 'Nobelium', 'Nihonium'],
  },

  /* One semantic grouping of the shared English key list serves all seven
   * language decks. Within a deck, two unknown words of the same kind are
   * what make a day feel like the last one. */
  _languages: {
    'numbers': ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'],
    'colors': ['red', 'blue', 'green', 'yellow', 'black', 'white'],
    'courtesy': ['hello', 'goodbye', 'please', 'thank you', 'yes', 'no'],
    'people': ['friend', 'man', 'woman', 'boy', 'girl'],
    'time': ['day', 'night', 'today', 'tomorrow'],
    'places': ['house', 'school', 'city', 'country'],
    'qualities': ['big', 'small', 'hot', 'cold'],
    'feelings': ['love', 'happy', 'sad'],
    'animals': ['dog', 'cat'],
    'sky': ['sun', 'moon'],
    'objects': ['book', 'car'],
    'sustenance': ['water', 'food'],
  },
};

/* Every language deck shares the _languages grouping. */
for (const lang of ['spanish', 'french', 'portuguese', 'german', 'italian', 'japanese', 'mandarin']) {
  FAMILIES[lang] = FAMILIES._languages;
}
delete FAMILIES._languages;

/* ------------------------------------------------------------------ *
 * Matching Pairs eligibility.
 *
 * A card only appears in Matching Pairs if BOTH sides physically fit a
 * tile -- Flashcard Flurry measures this live in the DOM, so it depends on
 * viewport width and the player's font-size setting. Study mode re-derives
 * rounds when the screen changes; Matchdle cannot, because the day's five
 * pairs are fixed and shared by everyone. So a puzzle has to be valid at
 * the WORST case or someone gets an unplayable board.
 *
 * Bar: 320px-wide screen at the "xl" font setting -> a 140px tile.
 * Landscape is strictly more permissive on real phones, so portrait binds.
 *
 * These lists were measured by running tools/measure-eligibility.js in the
 * browser console on the live app. Re-run it whenever deck data or tile CSS
 * changes; this file cannot measure anything itself (no DOM in Node).
 * ------------------------------------------------------------------ */

const ELIGIBILITY_BAR = '320px screen, xl font (140px tile)';

const MEASURED_INELIGIBLE = {
  flags: [],
  worldCapitals: [],
  usCapitals: [],
  // Question side ("What is the postal abbreviation for Massachusetts?")
  // wraps past the tile at this bar. The answers are fine; the prompts aren't.
  usStates: ['Massachusetts', 'Pennsylvania'],
  elements: [],
  // measured 2026-12-03: every numbered president fits at 140px, font xl
  usPresidents: [],
  landmarks: [],
  civilizations: [],
  continents: [],
  booksAuthors: [],
  filmsDirectors: [],
  spanish: [], french: [], german: [], italian: [], japanese: [], mandarin: [],
  // The card carries both gendered forms and overflows the tile.
  portuguese: ['thank you'],
};

/* Which source array each deck is tiered against, and which tuple slot
 * holds the key the curated lists use. */
const SOURCES = {
  flags:         { array: 'WORLD_FLAGS',   keyIndex: 1 },
  worldCapitals: { array: 'WORLD_CAPITALS', keyIndex: 0 },
  usCapitals:    { array: 'US_CAPITALS',   keyIndex: 0 },
  usStates:      { array: 'US_STATES',     keyIndex: 0 },
  elements:      { array: 'ELEMENTS',      keyIndex: 0 },
  usPresidents:  { array: 'PRESIDENTS',    keyIndex: 1 },
  landmarks:     { array: 'WORLD_LANDMARKS', keyIndex: 0 },
  civilizations: { array: 'ANCIENT_CIVILIZATIONS', keyIndex: 0 },
  continents:    { array: 'CONTINENTS_LANDFORMS', keyIndex: 0 },
  booksAuthors:  { array: 'BOOKS_AUTHORS', keyIndex: 0 },
  filmsDirectors:{ array: 'FILMS_DIRECTORS', keyIndex: 0 },
  /* All seven language decks are keyed by the shared English column. */
  spanish:       { array: 'SPANISH', keyIndex: 0 },
  french:        { array: 'SPANISH', keyIndex: 0 },
  portuguese:    { array: 'SPANISH', keyIndex: 0 },
  german:        { array: 'SPANISH', keyIndex: 0 },
  italian:       { array: 'SPANISH', keyIndex: 0 },
  japanese:      { array: 'SPANISH', keyIndex: 0 },
  mandarin:      { array: 'SPANISH', keyIndex: 0 },
};

/* ------------------------------------------------------------------ */

function extractArray(src, name) {
  const marker = `const ${name} = [`;
  const i = src.indexOf(marker);
  if (i < 0) throw new Error(`${name} not found in ${GENERATORS}`);
  const start = src.indexOf('[', i);
  let depth = 0, j = start;
  for (; j < src.length; j++) {
    if (src[j] === '[') depth++;
    else if (src[j] === ']') { depth--; if (depth === 0) { j++; break; } }
  }
  // eslint-disable-next-line no-eval
  return eval(src.slice(start, j));
}

const src = readFileSync(GENERATORS, 'utf8');
const problems = [];
const report = [];
const emitted = {};
let emittedFamilies = {};
let famReport = null;

for (const [deck, { array, keyIndex }] of Object.entries(SOURCES)) {
  const rows = extractArray(src, array);
  const realKeys = new Set(rows.map(r => r[keyIndex]));
  const { common, hard } = CURATED[deck];
  const ineligible = new Set(MEASURED_INELIGIBLE[deck] || []);
  for (const name of ineligible) {
    if (!realKeys.has(name)) problems.push(`MEASURED_INELIGIBLE.${deck}: "${name}" is not in ${array} -- re-measure`);
  }

  // Typo guard: every curated name must exist in the real data.
  for (const [tier, names] of [['common', common], ['hard', hard]]) {
    for (const name of names) {
      if (!realKeys.has(name)) {
        problems.push(`${deck}.${tier}: "${name}" is not in ${array}`);
      }
    }
  }
  const overlap = common.filter(n => hard.includes(n));
  for (const n of overlap) problems.push(`${deck}: "${n}" is in both common and hard`);

  // A card that can't render in Matching Pairs must never be tiered.
  for (const [tier, names] of [['common', common], ['hard', hard]]) {
    for (const name of names) {
      if (ineligible.has(name)) {
        problems.push(`${deck}.${tier}: "${name}" does not fit a Matching Pairs tile at ${ELIGIBILITY_BAR}`);
      }
    }
  }
  const eligibleCount = rows.length - [...ineligible].filter(n => realKeys.has(n)).length;
  const commonOk = common.filter(n => realKeys.has(n) && !ineligible.has(n));
  const hardOk = hard.filter(n => realKeys.has(n) && !ineligible.has(n));
  const medium = eligibleCount - commonOk.length - hardOk.length;

  // Matchdle needs 2 common + 2 medium + 1 hard from a single deck.
  if (commonOk.length < 2) problems.push(`${deck}: needs >=2 common, has ${commonOk.length}`);
  if (hardOk.length < 1) problems.push(`${deck}: needs >=1 hard, has ${hardOk.length}`);
  if (medium < 2) problems.push(`${deck}: needs >=2 medium, has ${medium}`);

  emitted[deck] = { common: commonOk, hard: hardOk, ineligible: [...ineligible].filter(n => realKeys.has(n)) };
  report.push({ deck, array, total: rows.length, elig: eligibleCount, common: commonOk.length, medium, hard: hardOk.length });
}

/* Validate every deck's families against its real keys. */
{
  famReport = {};
  for (const [deck, groups] of Object.entries(FAMILIES)) {
    const srcDef = SOURCES[deck];
    if (!srcDef) { problems.push(`FAMILIES has "${deck}" but SOURCES does not`); continue; }
    const realKeys = new Set(extractArray(src, srcDef.array).map(r => r[srcDef.keyIndex]));
    const membership = new Map();
    for (const [fam, members] of Object.entries(groups)) {
      if (members.length < 2) problems.push(`FAMILIES.${deck}["${fam}"] has fewer than 2 members`);
      for (const name of members) {
        if (!realKeys.has(name)) { problems.push(`FAMILIES.${deck}["${fam}"]: "${name}" is not in ${srcDef.array}`); continue; }
        if (!membership.has(name)) membership.set(name, []);
        membership.get(name).push(fam);
      }
    }
    emittedFamilies[deck] = Object.fromEntries([...membership].map(([k, v]) => [k, v]));
    famReport[deck] = { families: Object.keys(groups).length, grouped: membership.size, total: realKeys.size };
  }
}

console.log(`eligibility bar: ${ELIGIBILITY_BAR}`);
console.log();
console.log('deck            source           total  elig  common  medium  hard   2/2/1');
console.log('-'.repeat(78));
for (const r of report) {
  const ok = r.common >= 2 && r.medium >= 2 && r.hard >= 1 ? 'yes' : 'NO';
  console.log(
    r.deck.padEnd(15) + r.array.padEnd(17) +
    String(r.total).padStart(5) + String(r.elig).padStart(6) +
    String(r.common).padStart(8) + String(r.medium).padStart(8) +
    String(r.hard).padStart(6) + ok.padStart(8)
  );
}

if (famReport) {
  /* A family only yields a contender pair if it holds at least one hard AND
   * one medium. An all-common or all-hard family is stranded: it can never
   * produce a puzzle, and the deck quietly loses schedule capacity. */
  for (const [deck, groups] of Object.entries(FAMILIES)) {
    const srcDef = SOURCES[deck];
    if (!srcDef) continue;
    const { common, hard } = CURATED[deck];
    const stranded = [];
    let usable = 0;
    for (const [fam, members] of Object.entries(groups)) {
      const h = members.filter(m => hard.includes(m)).length;
      const med = members.filter(m => !hard.includes(m) && !common.includes(m)).length;
      if (h && med) usable++;
      else stranded.push(`${fam} (no ${h ? 'medium' : 'hard'})`);
    }
    famReport[deck].usable = usable;
    famReport[deck].stranded = stranded;
  }
  console.log();
  console.log('families        groups  usable  stranded');
  console.log('-'.repeat(70));
  for (const [deck, r] of Object.entries(famReport)) {
    console.log(deck.padEnd(15) + String(r.families).padStart(6) + String(r.usable).padStart(8) + '  ' + (r.stranded.length ? r.stranded.slice(0, 3).join(', ') : '-'));
  }
  console.log('\nA stranded family can never produce a contender pair. Move one of its');
  console.log('members to the other tier, or accept the lost capacity.');
}

if (problems.length) {
  console.error(`\n${problems.length} problem(s):`);
  for (const p of problems) console.error('  - ' + p);
  console.error('\nNothing written. Fix the CURATED lists and re-run.');
  process.exit(1);
}

const body = Object.entries(emitted).map(([deck, t]) =>
  `    ${deck}: {\n` +
  `      common: ${JSON.stringify(t.common)},\n` +
  `      hard: ${JSON.stringify(t.hard)},\n` +
  `      ineligible: ${JSON.stringify(t.ineligible)},\n` +
  `    },`
).join('\n');

const famJson = JSON.stringify(emittedFamilies, null, 2).split('\n').map((l, i) => i ? '  ' + l : l).join('\n');

const out = `'use strict';
/* Matchdle difficulty tiers. GENERATED by tools/build-tiers.mjs — do not edit.
 * Anything not listed is medium. Tiers describe the fact being tested, not
 * the fame of the country or state. */

(function () {
  const TIERS = {
${body}
  };

  /* Confusability families, per deck. A card absent from its deck's map is
   * distinctive: it competes with nothing, which makes it a safe anchor.
   * Contenders must share a family; anchors must be pairwise disjoint. */
  const FAMILIES = ${famJson};

  function matchdleFamilies(deck, key) {
    return (FAMILIES[deck] || {})[key] || [];
  }

  /* True when two cards in a deck could plausibly be mistaken for each other. */
  function matchdleCompetes(deck, a, b) {
    const fa = matchdleFamilies(deck, a), fb = matchdleFamilies(deck, b);
    return fa.some(f => fb.includes(f));
  }

  /* Cards that cannot render in a Matching Pairs tile at the worst
   * supported screen (${ELIGIBILITY_BAR}). Never put one in a puzzle. */
  function matchdleEligible(deck, key) {
    const t = TIERS[deck];
    return !t || !t.ineligible.includes(key);
  }

  function matchdleTier(deck, key) {
    const t = TIERS[deck];
    if (!t) return 'medium';
    if (t.common.includes(key)) return 'common';
    if (t.hard.includes(key)) return 'hard';
    return 'medium';
  }

  window.MATCHDLE_TIERS = TIERS;
  window.MATCHDLE_FAMILIES = FAMILIES;
  window.matchdleTier = matchdleTier;
  window.matchdleEligible = matchdleEligible;
  window.matchdleFamilies = matchdleFamilies;
  window.matchdleCompetes = matchdleCompetes;
})();
`;

if (dryRun) {
  console.log('\n--dry-run: no file written.');
} else {
  writeFileSync(OUT, out);
  console.log(`\nWrote ${OUT} (${out.length} bytes).`);
}
