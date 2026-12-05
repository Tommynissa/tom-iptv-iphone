# TOM IPTV pour iPhone

Cette version web reprend le catalogue, la recherche, le guide TV, le replay, les favoris et la reprise de lecture de TOM IPTV. Elle utilise le lecteur HTML5 du navigateur et conserve les comptes et la progression sur l’appareil.

## Essayer sur le Mac

Depuis le dossier qui contient `index.html`, démarre le serveur local puis ouvre `http://localhost:8080` et choisis « Explorer la démonstration sans abonnement ».

```sh
python3 -m http.server 8080 --bind 127.0.0.1
```

## Installer sur l’iPhone

Publie le contenu du dossier sur un hébergement statique HTTPS. Ouvre son adresse dans Safari, touche **Partager → Sur l’écran d’accueil**, active **Ouvrir comme app web** si l’option apparaît, puis touche **Ajouter**.

## Connecter ton fournisseur

Depuis une page HTTPS, saisis l’adresse HTTPS du serveur Xtream. Le serveur doit autoriser les requêtes de l’application via CORS lorsque les deux adresses ont des origines différentes. Le direct privilégie HLS (`.m3u8`). La compatibilité des films, séries et replays dépend des conteneurs et codecs fournis. La démonstration permet de parcourir l’interface sans compte ni flux vidéo.
