# Comeback

Comeback is a lost and found platform for campus, built with HTML/CSS/JS, **Firebase Authentication** (Google Sign-In), **Cloud Firestore** (realtime database) and **Firebase Hosting**.

## Features
- **Google Sign-In** with Firebase Auth
- **Report lost or found items** with a photo, category, location, date and description
- **Live search and filters**: keyword, Lost/Found/Returned, category, location. Updates in realtime through Firestore `onSnapshot`
- **Smart matching**: each lost item is scored against found items using category, keyword overlap, location and date. Matches appear on cards, in item details and in *My Reports*
- **Claim flow**: finders set a verification question, and owners answer it. Approving a claim opens a private in-app chat. No phone numbers or emails are ever shared
- **Mark as returned** and live campus stats
- **Chats section**: real-time private chat with unread red dots and new-message alerts. Either person can **block** the other, which stops the chat and any new claims on their items (enforced by Firestore rules)
- **Handover point**: finders say where the item is kept now (security office, library desk, and so on)
- **Share to WhatsApp and direct links** (`?item=ID`) for class groups
- **Campus heroes leaderboard** and a **notification badge** for pending claims and new matches

## Setup (about 5 minutes)
1. Go to https://console.firebase.google.com and **Add project**.
2. **Build → Authentication → Get started → Sign-in method → Google → Enable**.
3. **Build → Firestore Database → Create database** (production mode, any region).
4. **Project settings → Your apps → Web (`</>`)**. Register the app, then copy the `firebaseConfig` into `firebase-config.js`.
5. In **Firestore → Rules**, paste the contents of `firestore.rules`, then click **Publish**.

## Run locally
ES modules and Google popup sign-in need http, not `file://`:
```
npx serve .
```
Or use the VS Code **Live Server** extension. `localhost` is already an authorized domain in Firebase Auth.

## Deploy to Firebase Hosting
```
npm i -g firebase-tools
firebase login
firebase use --add      # pick your project
firebase deploy
```

Photos are compressed in the browser and stored inside the Firestore document, so no Cloud Storage bucket or billing plan is required.
