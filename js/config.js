// Constantes globales du monde CITY LIFE
export const BLOCK = 64;          // distance entre deux carrefours (m)
export const N = 13;              // grille de N x N carrefours (ville jusqu'à 12x12 îlots)
export const HALF = 6;            // décalage pour centrer la ville
export const ROAD_HW = 6;         // demi-largeur de chaussée
export const SIDEWALK = 3;        // largeur de trottoir
export const LANE = 2.1;          // décalage d'une voie depuis l'axe
export const WALK_OFF = 7.4;      // décalage du cheminement piéton
export const INSET = 9;           // distance arrêt avant carrefour
export const LOT = 23;            // taille d'une parcelle
export const CURB_H = 0.15;       // hauteur trottoirs / parcelles

export const nodeX = (i) => (i - HALF) * BLOCK;
export const nodeZ = (j) => (j - HALF) * BLOCK;

export const SPEEDS = [1, 2, 5, 10, 50];
export const GAME_MIN_PER_SEC = 0.25; // x1 : 4 secondes réelles = 1 minute de jeu (journée = 96 min)
export const WORK_START = 8, WORK_END = 17;

export const FIRST_NAMES = ['Léa','Lucas','Emma','Hugo','Chloé','Louis','Manon','Jules','Camille','Nathan','Inès','Arthur','Sarah','Paul','Julie','Tom','Alice','Théo','Zoé','Adam','Clara','Noah','Lina','Gabriel','Eva','Raphaël','Jade','Léo','Anna','Victor','Lou','Maël','Rose','Sacha','Mila','Nino','Elsa','Axel','Iris','Simon'];
export const LAST_NAMES = ['Martin','Bernard','Dubois','Thomas','Robert','Richard','Petit','Durand','Leroy','Moreau','Simon','Laurent','Lefèvre','Michel','Garcia','David','Bertrand','Roux','Vincent','Fournier','Morel','Girard','André','Mercier','Dupont','Lambert','Bonnet','François','Martinez','Legrand'];
export const STREET_NAMES = ['rue des Tilleuls','avenue Victor-Hugo','rue de la Gare','rue du Moulin','boulevard Pasteur','rue des Écoles','rue Jean-Jaurès','allée des Chênes','rue de la Paix','avenue de la République','rue du Lavoir','rue des Vignes','chemin des Prés','rue Voltaire','rue de l\'Église','avenue des Platanes','rue Saint-Martin','rue des Lilas','rue du Marché','quai des Mariniers'];

export function rand(a = 1, b) { return b === undefined ? Math.random() * a : a + Math.random() * (b - a); }
export function randi(a, b) { return Math.floor(rand(a, b + 1)); }
export function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
export function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
export function lerp(a, b, t) { return a + (b - a) * t; }
let _uid = 1;
export function uid() { return _uid++; }
export function setUid(v) { _uid = Math.max(_uid, v); }
export function getUid() { return _uid; }
