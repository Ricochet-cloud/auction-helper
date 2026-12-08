// Firebase 웹 앱 설정 (웹에 공개돼도 괜찮은 값이에요. 보안은 firestore.rules가 담당)
export const firebaseConfig = {
  apiKey: "AIzaSyBymHQZdhelXlvGfhBP484CJr55oMUKQy8",
  authDomain: "auction-helper-906bf.firebaseapp.com",
  projectId: "auction-helper-906bf",
  storageBucket: "auction-helper-906bf.firebasestorage.app",
  messagingSenderId: "210435080748",
  appId: "1:210435080748:web:20d8c5ef3fb4295363c789",
};

// 실거래가 중계 Worker 주소 (wrangler deploy 후 나오는 https://...workers.dev 주소)
export const workerUrl = "https://auction-helper-proxy.ricochet-auction.workers.dev";
