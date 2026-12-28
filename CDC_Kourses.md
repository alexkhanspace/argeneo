# Cahier des charges — Kourses

> Version 1.1 — 28/12/2026. Validé ; ajouts : nom, nivactif, foyer paramétrable, repas non cuisinés, DLC à la voix.

## 1. Objectif

Une web app familiale, privée, qui :
- **propose les repas de la semaine** (Gemini) à partir de **nos recettes connues**, de nos **profils** et de nos **contraintes** ;
- **calcule la liste de courses** et son **coût réel** à partir des **prix Leclerc** (export Belfort) ;
- **tient le budget** et évite la question quotidienne « on mange quoi ? » ;
- **apprend** de nous au fil du temps (mémoire + historique).

Pas de Picard dans cette version.

## 2. Utilisateurs et profils

Un **foyer** regroupe un nombre **paramétrable** de **personnes** (on en ajoute, retire ou désactive à tout moment ; des invités ponctuels peuvent être ajoutés à un repas). Chaque personne a un profil :

| Champ | Usage |
|---|---|
| Prénom, avatar | Affichage |
| Âge, sexe, poids, taille | Calcul des besoins caloriques (formule Mifflin-St Jeor) |
| Niveau d'activité (sédentaire → très sportif) | Ajuste les besoins et les portions |
| Objectif (maintien, perte, prise de masse) | Oriente les propositions |
| **Allergies** (les 14 allergènes réglementaires UE + texte libre) | **Exclusion stricte** des recettes et produits |
| Régime (végétarien, sans porc, halal, sans gluten…) | Exclusion ou adaptation |
| N'aime pas / adore | Préférences douces (Gemini évite ou favorise) |

Plusieurs comptes de connexion peuvent partager un foyer (ex. les deux parents).
Les données de santé (poids, allergies) restent **sur notre serveur**. Gemini ne reçoit que ce qui est
nécessaire (besoins, exclusions), **sans nom de famille ni identifiant**.

## 3. Fonctionnalités

### 3.1 Catalogue de prix Leclerc
- **Import des CSV Leclerc** (format `noart;ean;codelec;libelle;libelle_long;prix_ttc;nivactif;image;…`).
  Source principale : **drive** (`belfort_drive_d01.csv`, 29 000 produits avec prix) ; le fichier magasin
  (190 000 lignes) est optionnel. Le foyer choisit la source de prix préférée (repli sur l'autre).
- **Colonne `nivactif`** : 0 nouveau non référencé, 1 vendu récemment, 2 en stock, 3 nouveau référencé,
  5 en sommeil, 6 en sommeil retiré des caisses, 9 retiré des caisses. **Disponibles = 1, 2 et 3** ;
  les autres sont importés mais masqués (et jamais proposés dans une liste).
- **Ré-import** pour mettre à jour les prix : les prix changés sont historisés (évolution du prix d'un produit).
- **Contenance extraite du libellé** (`500G`, `1.1L`, `X6`…) → **prix au kilo / litre / pièce**.
  Lisible automatiquement pour environ 2 produits sur 3 ; le reste se corrige à la main ou par Gemini.
- **Rayon** déduit du code `codelec` (épicerie, boissons, hygiène, entretien, bazar…).
- **Photo produit** issue de la colonne `image`.
- **Valeurs nutritionnelles** : presque absentes de l'export → complétées via **Open Food Facts** à partir de l'EAN.
- **Correspondance ingrédient ↔ produit** : « 200 g de penne » → produit Leclerc choisi (le moins cher, ou
  notre marque habituelle). Gemini propose le rapprochement, on valide une fois, l'app s'en souvient.

### 3.2 Recettes
- Fiche recette : titre, **photo**, nombre de personnes, ingrédients + quantités, étapes,
  **temps de préparation**, **temps de cuisson**, difficulté, tags (rapide, enfants, batch cooking, hiver…),
  **coût estimé** et **coût par portion**, apports nutritionnels estimés.
- Origine : **nos recettes** (connues, faites de temps en temps) ou **suggestion Gemini** (on peut l'adopter).
- **Dictée au micro** : « Le gratin de la grand-mère : pommes de terre, crème, lardons, une heure au four… »
  → Gemini structure la fiche → on relit → on enregistre.
- Filtres : temps max (ex. < 30 min en semaine), coût, type de plat, saison.
- **Photos** : générées par Gemini (image) une fois par recette et stockées sur le serveur, ou photo
  prise avec le téléphone.

### 3.3 Planning de la semaine
- Grille 7 jours × repas (déjeuner, dîner ; petit-déjeuner optionnel).
- **Absences** : par personne et par repas (« Paul absent mardi et mercredi midi »), ou toute la semaine
  (« pas à la maison du 12 au 16 »). Les quantités s'ajustent ; les repas sans personne disparaissent.
- **Génération par Gemini** en respectant : profils, allergies, budget, absences, temps disponible,
  historique (pas le même plat deux semaines de suite), **priorité à nos recettes**, 1 ou 2 nouveautés au maximum.
- Changer un plat d'un clic (« autre idée », « moins cher », « plus rapide »), glisser-déposer entre jours.
- Valorisation des restes (le poulet rôti du dimanche → salade le lundi).
- **Repas prévu mais pas cuisiné** : « ce soir on n'a pas fait les lasagnes ». Deux choix :
  **reporter** (à un autre jour/créneau, échange si occupé) ou **annuler** (les ingrédients frais
  passent au placard pour ne pas être rachetés). La raison est notée ; l'app apprend (« le mercredi
  soir, souvent pas le temps » → plats plus rapides ce jour-là).

### 3.4 Budget
- **Budget semaine** défini par nous.
- **Budget conseillé** calculé par l'app : besoins du foyer × coût moyen observé dans l'historique,
  comparé aux repères publics (budget alimentaire moyen par personne). Affiché à côté du nôtre.
- Jauge en temps réel pendant la construction du menu et de la liste ; alerte en cas de dépassement.
- Suivi : dépense prévue vs budget, semaine après semaine (graphiques).

### 3.5 Liste de courses
- Générée depuis le menu : quantités **additionnées et arrondies au conditionnement réel**
  (3 recettes avec de la crème = 1 brique de 50 cl, pas 3).
- **Rangée par rayon**, avec photo, prix, cases à cocher en magasin.
- **Produits hors alimentaire** : recherche dans le catalogue (bazar, hygiène, entretien, animaux…)
  ou ajout libre (« ampoules »).
- **Articles récurrents** (papier toilette toutes les 2 semaines, lessive tous les mois…).
- **Placard** : ce qu'on a déjà → retiré de la liste.
- **Signaler un manque** : « plus de beurre » (bouton ou micro) → ajouté à la liste de la semaine ;
  ou, en cours de recette, « il manque la crème » → Gemini propose un remplacement ou un autre plat.
- **Export** : PDF, texte à partager (WhatsApp, SMS, e-mail), CSV, copie dans le presse-papiers.

### 3.5 bis Placard et DLC
- Inventaire frigo / congélateur / placard avec **DLC** (ou DDM).
- **Saisie rapide à la voix** : « les yaourts périment le 5, le poulet à consommer avant mardi,
  le jambon jeudi » → Gemini comprend les dates relatives → on valide.
- Alertes « à consommer en priorité » ; le planificateur privilégie les recettes qui utilisent
  ces produits ; ce qui est au placard est retiré de la liste de courses.

### 3.6 Voix (micro)
- Bouton micro présent partout. Exemples :
  - « On n'est pas là jeudi soir. »
  - « Il n'y a plus de lait. »
  - « Ajoute du liquide vaisselle. »
  - « Voilà comment on fait le chili… » (ajout de recette)
  - « Trouve un plat plus rapide pour mercredi. »
  - « Ce soir on n'a pas fait le gratin, on le décale à demain. »
  - « Le lait expire le 3 janvier. »
- Technique : l'audio est envoyé à **Gemini** (compréhension audio native, fonctionne sur iPhone comme sur
  Android) qui renvoie une **action structurée** ; l'app affiche ce qu'elle a compris et demande confirmation
  avant d'enregistrer.

### 3.7 Mémoire et historique
- **Historique** : tous les menus passés, les plats réellement mangés, les listes et les dépenses.
- **Avis** après le repas : 👍 / 👎 / « à refaire souvent » / commentaire (« trop salé », « les enfants ont adoré »).
- **Mémoire du foyer** : des faits appris et modifiables, réinjectés dans chaque demande à Gemini.
  Exemples : « Léa ne mange pas de champignons », « le vendredi c'est pizza maison », « on fait les courses le samedi ».
  Ils viennent de nos avis, de la voix (« retiens que… ») ou d'une saisie directe.
  Un écran « Ce que l'app sait de nous » permet de les relire, corriger ou supprimer.
- Statistiques : plats les plus faits, coût moyen par repas, évolution du budget.

### 3.8 PDF
- **PDF d'une recette** (quantités ajustées au nombre de personnes choisi).
- **PDF de la semaine** : planning + recettes du jour + liste de courses.
- **Livre de recettes** : toutes nos recettes, avec sommaire.
- Générés dans le navigateur (`@react-pdf/renderer`) : aucune charge sur le serveur.

## 4. Design et expérience

- **Mobile d'abord** (consultation en magasin), très bien aussi sur ordinateur.
- Visuel riche : **photos de plats** en grand, photos produits, illustrations, icônes, couleurs par
  type de repas, animations légères.
- **Graphiques** : jauge de budget, dépenses par rayon (donut), évolution semaine après semaine,
  répartition nutritionnelle de la semaine.
- Thème clair / sombre.
- **Installable sur le téléphone** (PWA), avec la liste de courses consultable **hors ligne** en magasin.

## 5. Architecture technique

```
nginx (VPS Argeneo) ─┬─ argeneo.fr          → Argeneo (inchangé)
                     └─ courses.argeneo.fr  → Kourses
                           ├── /     → React (Vite + TypeScript), fichiers statiques
                           └── /api  → backend Node (Fastify + TypeScript), 127.0.0.1:8081, systemd
                                          ├── PostgreSQL local : base « courses », rôle dédié
                                          ├── Gemini API (texte, audio, image)
                                          └── Open Food Facts (nutrition par EAN)
```

- **Même VPS qu'Argeneo**, sans Docker, sur le même modèle (systemd, nginx, certbot, backups quotidiens).
- **Base séparée** dans le PostgreSQL existant ; aucun accès croisé avec Argeneo.
- **Backend Node** plutôt que Spring Boot : environ 80 Mo de RAM contre 500 Mo (le VPS n'a que 3,5 Go et pas de swap).
  Ajout recommandé d'un **swap de 2 Go**.
- **Gemini** : modèle configurable (`GEMINI_MODEL`), cible **Gemini 3.5** — identifiant exact vérifié dans la
  documentation Google au moment du développement. Clé API uniquement côté serveur (`/etc/courses/courses.env`).
  Réponses en **JSON structuré** validé par schéma.
- **Photos** : produits via l'URL du catalogue ; recettes stockées sur le disque du serveur.
- **Authentification** : e-mail + mot de passe, sessions longues sur le téléphone.
- **Déploiement automatique** par GitHub Actions à chaque push sur `main`, comme Argeneo.

## 6. Données principales

`foyer`, `utilisateur`, `personne` (profil), `produit` (catalogue Leclerc), `prix_historique`,
`recette`, `recette_ingredient`, `ingredient_produit` (correspondances), `semaine`, `repas`, `absence`,
`liste_courses`, `article_liste`, `article_recurrent`, `placard`, `avis`, `memoire` (faits),
`depense`.

## 7. Découpage en versions

| Version | Contenu |
|---|---|
| **V1** | Import Leclerc, profils, recettes (saisie + micro), menu Gemini, absences, liste de courses + hors alimentaire, budget, export, PDF recette et semaine, déploiement |
| **V2** | Mémoire et avis, historique et statistiques, signalement d'un manque, placard, articles récurrents, photos générées |
| **V3** | Mode hors ligne complet, budget conseillé affiné par l'historique, nutrition détaillée par personne |

## 8. Points à valider

1. ✅ Domaine : `courses.argeneo.fr`.
2. ✅ Nom : **Kourses**.
3. Drive par défaut, magasin importable ; source de prix réglable par foyer.
4. ✅ `nivactif` : voir 3.1.
5. Usage privé : application protégée par mot de passe, inscription sur invitation uniquement.
6. ✅ Foyer paramétrable dans l'app.
