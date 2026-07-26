// 1. Go to https://console.firebase.google.com -> your project -> Project settings (gear icon)
// 2. Scroll to "Your apps" -> add a Web app (</>) if you haven't already
// 3. Copy the firebaseConfig object it gives you and paste the values below.
// 4. Make sure Realtime Database + Anonymous Authentication are enabled (see SETUP.md).

const firebaseConfig = {
  apiKey: "AIzaSyAyh5RfdmfQB594TF43YUIS9MPdknI4Zpw",
  authDomain: "battleship-88756.firebaseapp.com",
  databaseURL: "https://battleship-88756-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "battleship-88756",
  storageBucket: "battleship-88756.firebasestorage.app",
  messagingSenderId: "414464466745",
  appId: "1:414464466745:web:db319d9787e35293f012e8"
};

firebase.initializeApp(firebaseConfig);
