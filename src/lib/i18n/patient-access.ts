/**
 * Centralized Patient-Access Localization Dictionary (ADR-030 / Slice D + Tier 2).
 * Supports 5 languages: English (en), Hindi (hi), Marathi (mr), Bengali (bn), Tamil (ta).
 *
 * NOTE: Non-English strings (`hi`, `mr`, `bn`, `ta`) are DRAFT evaluation translations
 * and MUST undergo native-speaker & practicing-clinician review before any real
 * hospital deployment.
 */

export const PATIENT_LOCALES = ["en", "hi", "mr", "bn", "ta"] as const;
export type PatientLocale = (typeof PATIENT_LOCALES)[number];

export const PATIENT_LOCALE_OPTIONS: readonly {
  code: PatientLocale;
  label: string;
  shortLabel: string;
}[] = [
  { code: "en", label: "English", shortLabel: "EN" },
  { code: "hi", label: "हिन्दी", shortLabel: "हिन्दी" },
  { code: "mr", label: "मराठी", shortLabel: "मराठी" },
  { code: "bn", label: "বাংলা", shortLabel: "বাংলা" },
  { code: "ta", label: "தமிழ்", shortLabel: "தமிழ்" },
];

export function parsePatientLocale(value?: string | null): PatientLocale {
  const normalized = value?.trim().toLowerCase();
  if (
    normalized === "hi" ||
    normalized === "mr" ||
    normalized === "bn" ||
    normalized === "ta"
  ) {
    return normalized;
  }
  return "en";
}

export interface PatientAccessStrings {
  brandTitle: string;
  languageLabel: string;
  emergencyBanner: string;
  emergencySub: string;
  demoOtpNotice: string;
  smsConsentLabel: string;
  back: string;
  next: string;
  submit: string;
  cancel: string;
  printReceipt: string;
  startNewSession: string;
  idleResetNotice: string;
  department: string;
  doctor: string;
  anyDoctor: string;
  date: string;
  slot: string;
  noSlots: string;
  seatsLeft: string;
  visitType: string;
  newVisit: string;
  followUpVisit: string;
  fullName: string;
  phone: string;
  ageYears: string;
  gender: string;
  male: string;
  female: string;
  other: string;
  reason: string;
  sendOtp: string;
  otpCode: string;
  otpHint: string;
  confirmBooking: string;
  tokenHeading: string;
  scanToTrack: string;
  openTracker: string;
  kioskTitle: string;
  kioskSubtitle: string;
  kioskPairTitle: string;
  kioskPairDesc: string;
  kioskPairButton: string;
  kioskTokenLabel: string;
  kioskWalkInTab: string;
  kioskCheckInTab: string;
  kioskCheckInCode: string;
  kioskCheckInButton: string;
  kioskCheckInDone: string;
  bookTitle: string;
  bookSubtitle: string;
  bookReservationNote: string;
  trackerTitle: string;
  trackerPrivacyNote: string;
  nowServing: string;
  yourToken: string;
  peopleAhead: string;
  estimatedWait: string;
  minutes: string;
  delayNotice: string;
  arrivalInstructions: string;
  cancelBooking: string;
  cancelledConfirm: string;
  notFoundCode: string;
  tvTitle: string;
  tvNextUp: string;
  tvWaiting: string;
  tvNoActive: string;
  tvPrivacyFooter: string;
  tvRoom: string;
  facilityCode: string;
  loadSlots: string;
}

const EN: PatientAccessStrings = {
  brandTitle: "HospitalOS — DEMO OPD Access",
  languageLabel: "Language",
  emergencyBanner: "Medical Emergency? Go directly to the Emergency Room or alert Reception.",
  emergencySub: "Do not wait in the OPD kiosk queue for chest pain, severe breathlessness, bleeding, or unconsciousness.",
  demoOtpNotice: "OTP verification uses single-use, expiring server-bound challenges. Real SMS delivery requires a configured TRAI-DLT gateway.",
  smsConsentLabel: "I consent to receive booking & queue updates by SMS (optional; opt out anytime at reception).",
  back: "Back",
  next: "Continue",
  submit: "Submit",
  cancel: "Cancel",
  printReceipt: "Print Token Slip",
  startNewSession: "Finish & Clear Screen",
  idleResetNotice: "Screen resets automatically for privacy in",
  department: "Department",
  doctor: "Doctor",
  anyDoctor: "Any Available Doctor",
  date: "Preferred Date",
  slot: "Available Time Slot",
  noSlots: "No open slots available for this selection.",
  seatsLeft: "seats left",
  visitType: "Visit Type",
  newVisit: "New Consultation",
  followUpVisit: "Follow-Up Visit",
  fullName: "Full Name",
  phone: "Mobile Number",
  ageYears: "Age (Years)",
  gender: "Gender",
  male: "Male",
  female: "Female",
  other: "Other",
  reason: "Brief Reason for Visit",
  sendOtp: "Send Verification Code",
  otpCode: "Verification Code",
  otpHint: "6-digit single-use code",
  confirmBooking: "Confirm Reservation",
  tokenHeading: "Your OPD Token",
  scanToTrack: "Scan QR to track live queue status (no personal data inside QR)",
  openTracker: "Open Live Queue Tracker",
  kioskTitle: "Self-Service OPD Token Kiosk",
  kioskSubtitle: "Select your language, book a walk-in token, or check in with your booking QR code.",
  kioskPairTitle: "Pair Hospital Kiosk Device",
  kioskPairDesc: "Administrator setup only: enter the revocable device token issued in Queue Center → Kiosk Devices. Staff cookies are never used.",
  kioskPairButton: "Activate Kiosk",
  kioskTokenLabel: "Device Token",
  kioskWalkInTab: "Walk-In Token",
  kioskCheckInTab: "Check In with Code",
  kioskCheckInCode: "Booking Access Code",
  kioskCheckInButton: "Check In Now",
  kioskCheckInDone: "You are checked in and added to the waiting queue.",
  bookTitle: "Book an OPD Appointment Online",
  bookSubtitle: "Reserve a time slot remotely without waiting in line at the counter.",
  bookReservationNote: "Important: Remote booking reserves your slot only. You enter the waiting queue once you check in at the hospital.",
  trackerTitle: "Live Queue Tracker",
  trackerPrivacyNote: "For your privacy, no name, phone number, or medical record is displayed on this page.",
  nowServing: "Now Serving",
  yourToken: "Your Token",
  peopleAhead: "Patients Ahead",
  estimatedWait: "Estimated Wait",
  minutes: "min",
  delayNotice: "Clinic running behind schedule by",
  arrivalInstructions: "Please arrive 10 minutes before your slot and check in at the Reception Desk or Lobby Kiosk.",
  cancelBooking: "Cancel Reservation",
  cancelledConfirm: "Your reservation has been cancelled and the slot seat has been released.",
  notFoundCode: "Tracking code was not found, has expired, or was revoked.",
  tvTitle: "OPD Waiting Room Board",
  tvNextUp: "Next",
  tvWaiting: "Waiting",
  tvNoActive: "No active clinics open right now.",
  tvPrivacyFooter: "Token numbers only — patient privacy protected.",
  tvRoom: "Room",
  facilityCode: "Hospital Code",
  loadSlots: "Show Available Slots",
};

const HI: PatientAccessStrings = {
  brandTitle: "HospitalOS — DEMO ओपीडी सेवा",
  languageLabel: "भाषा",
  emergencyBanner: "आपातकालीन स्थिति? कृपया सीधे इमरजेंसी कक्ष में जाएं या रिसेप्शन को सूचित करें।",
  emergencySub: "सीने में दर्द, सांस लेने में तकलीफ, रक्तस्राव या बेहोशी के लिए ओपीडी कतार में प्रतीक्षा न करें।",
  demoOtpNotice: "OTP सत्यापन एक बार उपयोग होने वाले, समय-सीमित सर्वर चैलेंज का उपयोग करता है। वास्तविक SMS के लिए TRAI-DLT गेटवे आवश्यक है।",
  smsConsentLabel: "मैं SMS द्वारा बुकिंग और कतार अपडेट प्राप्त करने की सहमति देता/देती हूँ (वैकल्पिक)।",
  back: "पीछे",
  next: "आगे बढ़ें",
  submit: "जमा करें",
  cancel: "रद्द करें",
  printReceipt: "टोकन पर्ची प्रिंट करें",
  startNewSession: "समाप्त करें और स्क्रीन साफ करें",
  idleResetNotice: "गोपनीयता के लिए स्क्रीन स्वतः रीसेट होगी:",
  department: "विभाग",
  doctor: "डॉक्टर",
  anyDoctor: "कोई भी उपलब्ध डॉक्टर",
  date: "पसंदीदा तिथि",
  slot: "उपलब्ध समय स्लॉट",
  noSlots: "इस चयन के लिए कोई खुला स्लॉट उपलब्ध नहीं है।",
  seatsLeft: "सीट शेष",
  visitType: "परामर्श प्रकार",
  newVisit: "नया परामर्श",
  followUpVisit: "फ़ॉलो-अप परामर्श",
  fullName: "पूरा नाम",
  phone: "मोबाइल नंबर",
  ageYears: "आयु (वर्ष)",
  gender: "लिंग",
  male: "पुरुष",
  female: "महिला",
  other: "अन्य",
  reason: "आने का संक्षिप्त कारण",
  sendOtp: "सत्यापन कोड भेजें",
  otpCode: "सत्यापन कोड",
  otpHint: "6 अंकों का एक बार उपयोग कोड",
  confirmBooking: "बुकिंग की पुष्टि करें",
  tokenHeading: "आपका ओपीडी टोकन",
  scanToTrack: "लाइव कतार देखने के लिए QR स्कैन करें (QR में कोई निजी जानकारी नहीं होती)",
  openTracker: "लाइव कतार स्थिति खोलें",
  kioskTitle: "स्व-सेवा ओपीडी टोकन कियोस्क",
  kioskSubtitle: "भाषा चुनें, नया टोकन प्राप्त करें, या अपने बुकिंग कोड से चेक-इन करें।",
  kioskPairTitle: "अस्पताल कियोस्क डिवाइस जोड़ें",
  kioskPairDesc: "केवल व्यवस्थापक के लिए: Queue Center → Kiosk Devices में जारी डिवाइस टोकन दर्ज करें।",
  kioskPairButton: "कियोस्क सक्रिय करें",
  kioskTokenLabel: "डिवाइस टोकन",
  kioskWalkInTab: "वॉक-इन टोकन",
  kioskCheckInTab: "कोड से चेक-इन",
  kioskCheckInCode: "बुकिंग एक्सेस कोड",
  kioskCheckInButton: "अभी चेक-इन करें",
  kioskCheckInDone: "आपका चेक-इन हो गया है और आप प्रतीक्षा कतार में जुड़ गए हैं।",
  bookTitle: "ऑनलाइन ओपीडी अपॉइंटमेंट बुक करें",
  bookSubtitle: "काउंटर पर लाइन में लगे बिना घर से समय स्लॉट आरक्षित करें।",
  bookReservationNote: "महत्वपूर्ण: ऑनलाइन बुकिंग केवल स्लॉट आरक्षित करती है। अस्पताल पहुंचकर चेक-इन करने पर ही आप कतार में जुड़ेंगे।",
  trackerTitle: "लाइव कतार ट्रैकर",
  trackerPrivacyNote: "आपकी गोपनीयता के लिए इस पृष्ठ पर कोई नाम, फ़ोन नंबर या चिकित्सीय रिकॉर्ड नहीं दिखाया जाता।",
  nowServing: "अभी चल रहा टोकन",
  yourToken: "आपका टोकन",
  peopleAhead: "आगे मरीज़",
  estimatedWait: "अनुमानित प्रतीक्षा समय",
  minutes: "मिनट",
  delayNotice: "क्लीनिक अपने समय से विलंब से चल रहा है:",
  arrivalInstructions: "कृपया अपने समय से 10 मिनट पहले पहुंचें और रिसेप्शन डेस्क या कियोस्क पर चेक-इन करें।",
  cancelBooking: "बुकिंग रद्द करें",
  cancelledConfirm: "आपकी बुकिंग रद्द कर दी गई है और स्लॉट सीट वापस जारी कर दी गई है।",
  notFoundCode: "ट्रैकिंग कोड नहीं मिला, समाप्त हो गया है या रद्द कर दिया गया है।",
  tvTitle: "ओपीडी प्रतीक्षा कक्ष बोर्ड",
  tvNextUp: "अगले टोकन",
  tvWaiting: "प्रतीक्षारत",
  tvNoActive: "इस समय कोई सक्रिय क्लीनिक खुला नहीं है।",
  tvPrivacyFooter: "केवल टोकन नंबर — रोगी की गोपनीयता सुरक्षित।",
  tvRoom: "कक्ष",
  facilityCode: "अस्पताल कोड",
  loadSlots: "उपलब्ध स्लॉट देखें",
};

const MR: PatientAccessStrings = {
  brandTitle: "HospitalOS — DEMO ओपीडी सेवा",
  languageLabel: "भाषा",
  emergencyBanner: "वैद्यकीय आपत्कालीन स्थिती? कृपया थेट आपत्कालीन विभागात जा किंवा रिसेप्शनला कळवा.",
  emergencySub: "छातीत दुखणे, श्वास घेण्यास त्रास, रक्तस्त्राव किंवा बेशुद्धीसाठी ओपीडी रांगेत थांबू नका.",
  demoOtpNotice: "OTP पडताळणी एकदाच वापरता येणाऱ्या, मर्यादित काळाच्या सर्व्हर चॅलेंजवर आधारित आहे. खऱ्या SMS साठी TRAI-DLT गेटवे आवश्यक आहे.",
  smsConsentLabel: "मी SMS द्वारे बुकिंग आणि रांगेचे अपडेट्स मिळवण्यास संमती देतो/देते (पर्यायी).",
  back: "मागे",
  next: "पुढे जा",
  submit: "सबमिट करा",
  cancel: "रद्द करा",
  printReceipt: "टोकन पावती प्रिंट करा",
  startNewSession: "पूर्ण करा आणि स्क्रीन साफ करा",
  idleResetNotice: "गोपनीयतेसाठी स्क्रीन आपोआप रीसेट होईल:",
  department: "विभाग",
  doctor: "डॉक्टर",
  anyDoctor: "कोणतेही उपलब्ध डॉक्टर",
  date: "पसंतीची तारीख",
  slot: "उपलब्ध वेळ स्लॉट",
  noSlots: "या निवडीसाठी कोणताही खुला स्लॉट उपलब्ध नाही.",
  seatsLeft: "जागा शिल्लक",
  visitType: "भेटीचा प्रकार",
  newVisit: "नवीन सल्लामसलत",
  followUpVisit: "फॉलो-अप भेट",
  fullName: "पूर्ण नाव",
  phone: "मोबाईल नंबर",
  ageYears: "वय (वर्षे)",
  gender: "लिंग",
  male: "पुरुष",
  female: "स्त्री",
  other: "इतर",
  reason: "भेटीचे थोडक्यात कारण",
  sendOtp: "पडताळणी कोड पाठवा",
  otpCode: "पडताळणी कोड",
  otpHint: "6 अंकी एकदाच वापरण्याचा कोड",
  confirmBooking: "बुकिंग निश्चित करा",
  tokenHeading: "तुमचे ओपीडी टोकन",
  scanToTrack: "लाईव्ह रांग पाहण्यासाठी QR स्कॅन करा (QR मध्ये वैयक्तिक माहिती नाही)",
  openTracker: "लाईव्ह रांग ट्रॅकर उघडा",
  kioskTitle: "स्वयं-सेवा ओपीडी टोकन कियोस्क",
  kioskSubtitle: "भाषा निवडा, वॉक-इन टोकन घ्या किंवा बुकिंग कोडने चेक-इन करा.",
  kioskPairTitle: "रुग्णालय कियोस्क डिव्हाइस जोडा",
  kioskPairDesc: "फक्त प्रशासकासाठी: Queue Center → Kiosk Devices मधून दिलेला डिव्हाइस टोकन टाका.",
  kioskPairButton: "कियोस्क सुरू करा",
  kioskTokenLabel: "डिव्हाइस टोकन",
  kioskWalkInTab: "वॉक-इन टोकन",
  kioskCheckInTab: "कोडने चेक-इन",
  kioskCheckInCode: "बुकिंग अॅक्सेस कोड",
  kioskCheckInButton: "आता चेक-इन करा",
  kioskCheckInDone: "तुमचे चेक-इन झाले असून तुम्हाला प्रतीक्षा रांगेत जोडले आहे.",
  bookTitle: "ऑनलाईन ओपीडी अपॉइंटमेंट बुक करा",
  bookSubtitle: "काउंटरवर रांगेत न थांबता दूरवरून वेळ स्लॉट आरक्षित करा.",
  bookReservationNote: "महत्त्वाचे: ऑनलाईन बुकिंग फक्त स्लॉट आरक्षित करते. रुग्णालयात चेक-इन केल्यावरच तुम्ही रांगेत येता.",
  trackerTitle: "लाईव्ह रांग ट्रॅकर",
  trackerPrivacyNote: "गोपनीयतेसाठी या पानावर नाव, फोन नंबर किंवा वैद्यकीय नोंद दाखवली जात नाही.",
  nowServing: "सध्या चालू टोकन",
  yourToken: "तुमचे टोकन",
  peopleAhead: "पुढे असलेले रुग्ण",
  estimatedWait: "अंदाजित प्रतीक्षा वेळ",
  minutes: "मिनिटे",
  delayNotice: "क्लिनिक ठरलेल्या वेळेपेक्षा उशिराने सुरू आहे:",
  arrivalInstructions: "कृपया स्लॉटच्या 10 मिनिटे आधी या आणि रिसेप्शन किंवा कियोस्कवर चेक-इन करा.",
  cancelBooking: "बुकिंग रद्द करा",
  cancelledConfirm: "तुमचे बुकिंग रद्द केले गेले आहे आणि जागा पुन्हा खुली केली आहे.",
  notFoundCode: "ट्रॅकिंग कोड सापडला नाही, कालबाह्य झाला किंवा रद्द केला आहे.",
  tvTitle: "ओपीडी प्रतीक्षा कक्ष फलक",
  tvNextUp: "पुढील",
  tvWaiting: "प्रतीक्षेत",
  tvNoActive: "सध्या कोणतेही सक्रिय क्लिनिक खुले नाही.",
  tvPrivacyFooter: "फक्त टोकन क्रमांक — रुग्णाची गोपनीयता सुरक्षित.",
  tvRoom: "खोली",
  facilityCode: "रुग्णालय कोड",
  loadSlots: "उपलब्ध स्लॉट दाखवा",
};

const BN: PatientAccessStrings = {
  brandTitle: "HospitalOS — DEMO ওপিডি পরিষেবা",
  languageLabel: "ভাষা",
  emergencyBanner: "জরুরি অবস্থা? অনুগ্রহ করে সরাসরি জরুরি বিভাগে যান বা রিসেপশনে জানান।",
  emergencySub: "বুকে ব্যথা, শ্বাসকষ্ট, রক্তপাত বা অজ্ঞান হওয়ার ক্ষেত্রে ওপিডি কিউতে অপেক্ষা করবেন না।",
  demoOtpNotice: "OTP যাচাইকরণ একবার ব্যবহারযোগ্য সময়সীমিত সার্ভার চ্যালেঞ্জ ব্যবহার করে। বাস্তব SMS-এর জন্য TRAI-DLT গেটওয়ে প্রয়োজন।",
  smsConsentLabel: "আমি SMS-এর মাধ্যমে বুকিং ও কিউ আপডেট পেতে সম্মত (ঐচ্ছিক)।",
  back: "পিছনে",
  next: "এগিয়ে যান",
  submit: "জমা দিন",
  cancel: "বাতিল করুন",
  printReceipt: "টোকেন স্লিপ প্রিন্ট করুন",
  startNewSession: "শেষ করুন ও স্ক্রিন পরিষ্কার করুন",
  idleResetNotice: "গোপনীয়তার জন্য স্ক্রিন স্বয়ংক্রিয়ভাবে রিসেট হবে:",
  department: "বিভাগ",
  doctor: "ডাক্তার",
  anyDoctor: "যেকোনো উপলব্ধ ডাক্তার",
  date: "পছন্দের তারিখ",
  slot: "উপলব্ধ সময় স্লট",
  noSlots: "এই নির্বাচনের জন্য কোনো খোলা স্লট নেই।",
  seatsLeft: "আসন বাকি",
  visitType: "ভিজিটের ধরন",
  newVisit: "নতুন পরামর্শ",
  followUpVisit: "ফলো-আপ ভিজিট",
  fullName: "পূর্ণ নাম",
  phone: "মোবাইল নম্বর",
  ageYears: "বয়স (বছর)",
  gender: "লিঙ্গ",
  male: "পুরুষ",
  female: "মহিলা",
  other: "অন্যান্য",
  reason: "আসার সংক্ষিপ্ত কারণ",
  sendOtp: "যাচাইকরণ কোড পাঠান",
  otpCode: "যাচাইকরণ কোড",
  otpHint: "৬ সংখ্যার একবার ব্যবহারযোগ্য কোড",
  confirmBooking: "বুকিং নিশ্চিত করুন",
  tokenHeading: "আপনার ওপিডি টোকেন",
  scanToTrack: "লাইভ কিউ দেখতে QR স্ক্যান করুন (QR-এ কোনো ব্যক্তিগত তথ্য থাকে না)",
  openTracker: "লাইভ কিউ ট্র্যাকার খুলুন",
  kioskTitle: "স্ব-পরিষেবা ওপিডি টোকেন কিয়স্ক",
  kioskSubtitle: "ভাষা নির্বাচন করুন, ওয়াক-ইন টোকেন নিন বা বুকিং কোড দিয়ে চেক-ইন করুন।",
  kioskPairTitle: "হাসপাতাল কিয়স্ক ডিভাইস যুক্ত করুন",
  kioskPairDesc: "শুধুমাত্র প্রশাসকের জন্য: Queue Center → Kiosk Devices থেকে প্রদত্ত ডিভাইস টোকেন দিন।",
  kioskPairButton: "কিয়স্ক সক্রিয় করুন",
  kioskTokenLabel: "ডিভাইস টোকেন",
  kioskWalkInTab: "ওয়াক-ইন টোকেন",
  kioskCheckInTab: "কোড দিয়ে চেক-ইন",
  kioskCheckInCode: "বুকিং অ্যাক্সেস কোড",
  kioskCheckInButton: "এখনই চেক-ইন করুন",
  kioskCheckInDone: "আপনার চেক-ইন সম্পন্ন হয়েছে এবং আপনাকে অপেক্ষমাণ তালিকায় যুক্ত করা হয়েছে।",
  bookTitle: "অনলাইনে ওপিডি অ্যাপয়েন্টমেন্ট বুক করুন",
  bookSubtitle: "কাউন্টারে লাইনে না দাঁড়িয়ে দূর থেকে সময় স্লট সংরক্ষণ করুন।",
  bookReservationNote: "গুরুত্বপূর্ণ: অনলাইন বুকিং কেবল স্লট সংরক্ষণ করে। হাসপাতালে চেক-ইন করার পরই আপনি অপেক্ষমাণ তালিকায় যুক্ত হবেন।",
  trackerTitle: "লাইভ কিউ ট্র্যাকার",
  trackerPrivacyNote: "গোপনীয়তার জন্য এই পাতায় কোনো নাম, ফোন নম্বর বা চিকিৎসা রেকর্ড দেখানো হয় না।",
  nowServing: "বর্তমানে চলছে",
  yourToken: "আপনার টোকেন",
  peopleAhead: "সামনে রোগী",
  estimatedWait: "আনুমানিক অপেক্ষা",
  minutes: "মিনিট",
  delayNotice: "ক্লিনিক নির্ধারিত সময়ের চেয়ে দেরিতে চলছে:",
  arrivalInstructions: "অনুগ্রহ করে নির্ধারিত সময়ের ১০ মিনিট আগে পৌঁছান এবং রিসেপশন বা কিয়স্কে চেক-ইন করুন।",
  cancelBooking: "বুকিং বাতিল করুন",
  cancelledConfirm: "আপনার বুকিং বাতিল করা হয়েছে এবং স্লটটি পুনরায় খুলে দেওয়া হয়েছে।",
  notFoundCode: "ট্র্যাকিং কোড পাওয়া যায়নি, মেয়াদ শেষ হয়েছে বা বাতিল করা হয়েছে।",
  tvTitle: "ওপিডি অপেক্ষমাণ কক্ষ বোর্ড",
  tvNextUp: "পরবর্তী",
  tvWaiting: "অপেক্ষমাণ",
  tvNoActive: "এই মুহূর্তে কোনো সক্রিয় ক্লিনিক খোলা নেই।",
  tvPrivacyFooter: "শুধুমাত্র টোকেন নম্বর — রোগীর গোপনীয়তা সুরক্ষিত।",
  tvRoom: "কক্ষ",
  facilityCode: "হাসপাতাল কোড",
  loadSlots: "উপলব্ধ স্লট দেখান",
};

const TA: PatientAccessStrings = {
  brandTitle: "HospitalOS — DEMO OPD சேவை",
  languageLabel: "மொழி",
  emergencyBanner: "மருத்துவ அவசரநிலையா? நேரடியாக அவசர சிகிச்சைப் பிரிவுக்குச் செல்லவும் அல்லது வரவேற்பில் தெரிவிக்கவும்.",
  emergencySub: "மார்பு வலி, மூச்சுத் திணறல், இரத்தப்போக்கு அல்லது மயக்கம் ஏற்பட்டால் OPD வரிசையில் காத்திருக்க வேண்டாம்.",
  demoOtpNotice: "OTP சரிபார்ப்பு ஒருமுறை பயன்படுத்தப்படும் காலாவதியாகும் சேவையக சவாலைப் பயன்படுத்துகிறது. உண்மையான SMS-க்கு TRAI-DLT நுழைவாயில் தேவை.",
  smsConsentLabel: "SMS மூலம் முன்பதிவு மற்றும் வரிசை அறிவிப்புகளைப் பெற ஒப்புக்கொள்கிறேன் (விருப்பத்திற்குரியது).",
  back: "பின்",
  next: "தொடரவும்",
  submit: "சமர்ப்பிக்கவும்",
  cancel: "ரத்து செய்",
  printReceipt: "டோக்கன் சீட்டை அச்சிடு",
  startNewSession: "முடித்து திரையை அழி",
  idleResetNotice: "தனியுரிமைக்காக திரை தானாக மீட்டமைக்கப்படும்:",
  department: "துறை",
  doctor: "மருத்துவர்",
  anyDoctor: "கிடைக்கும் எந்த மருத்துவரும்",
  date: "விரும்பும் தேதி",
  slot: "கிடைக்கும் நேர இடைவெளி",
  noSlots: "இந்தத் தேர்விற்கு திறந்த நேரங்கள் இல்லை.",
  seatsLeft: "இடங்கள் மீதம்",
  visitType: "வருகை வகை",
  newVisit: "புதிய ஆலோசனை",
  followUpVisit: "தொடர் வருகை",
  fullName: "முழுப் பெயர்",
  phone: "கைபேசி எண்",
  ageYears: "வயது (ஆண்டுகள்)",
  gender: "பாலினம்",
  male: "ஆண்",
  female: "பெண்",
  other: "மற்றவை",
  reason: "வருகைக்கான சுருக்கமான காரணம்",
  sendOtp: "சரிபார்ப்புக் குறியீட்டை அனுப்பு",
  otpCode: "சரிபார்ப்புக் குறியீடு",
  otpHint: "6 இலக்க ஒருமுறை பயன்படுத்தும் குறியீடு",
  confirmBooking: "முன்பதிவை உறுதி செய்",
  tokenHeading: "உங்கள் OPD டோக்கன்",
  scanToTrack: "நேரடி வரிசையைப் பார்க்க QR-ஐ ஸ்கேன் செய்யவும் (QR-இல் தனிப்பட்ட தரவு இல்லை)",
  openTracker: "நேரடி வரிசை கண்காணிப்பைத் திற",
  kioskTitle: "சுய-சேவை OPD டோக்கன் கியோஸ்க்",
  kioskSubtitle: "மொழியைத் தேர்ந்தெடுத்து, டோக்கன் பெறவும் அல்லது முன்பதிவு குறியீட்டுடன் செக்-இன் செய்யவும்.",
  kioskPairTitle: "மருத்துவமனை கியோஸ்க் சாதனத்தை இணைக்கவும்",
  kioskPairDesc: "நிர்வாகி அமைப்பு மட்டும்: Queue Center → Kiosk Devices வழங்கிய சாதன டோக்கனை உள்ளிடவும்.",
  kioskPairButton: "கியோஸ்க்கை இயக்கு",
  kioskTokenLabel: "சாதன டோக்கன்",
  kioskWalkInTab: "நேரடி டோக்கன்",
  kioskCheckInTab: "குறியீட்டுடன் செக்-இன்",
  kioskCheckInCode: "முன்பதிவு அணுகல் குறியீடு",
  kioskCheckInButton: "இப்போது செக்-இன் செய்",
  kioskCheckInDone: "நீங்கள் செக்-இன் செய்யப்பட்டு காத்திருப்பு வரிசையில் சேர்க்கப்பட்டுள்ளீர்கள்.",
  bookTitle: "ஆன்லைனில் OPD சந்திப்பை முன்பதிவு செய்யுங்கள்",
  bookSubtitle: "கவுண்டரில் வரிசையில் நிற்காமல் நேரத்தை முன்பதிவு செய்யுங்கள்.",
  bookReservationNote: "முக்கியம்: ஆன்லைன் முன்பதிவு நேரத்தை மட்டுமே ஒதுக்கும். மருத்துவமனையில் செக்-இன் செய்த பின்பே வரிசையில் சேர்வீர்கள்.",
  trackerTitle: "நேரடி வரிசை கண்காணிப்பு",
  trackerPrivacyNote: "தனியுரிமைக்காக பெயர், கைபேசி எண் அல்லது மருத்துவப் பதிவு எதுவும் இங்கே காட்டப்படாது.",
  nowServing: "தற்போது அழைக்கப்படுவது",
  yourToken: "உங்கள் டோக்கன்",
  peopleAhead: "முன்னால் உள்ள நோயாளிகள்",
  estimatedWait: "மதிப்பிடப்பட்ட காத்திருப்பு",
  minutes: "நிமிடம்",
  delayNotice: "கிளினிக் குறித்த நேரத்தை விட தாமதமாக இயங்குகிறது:",
  arrivalInstructions: "தயவுசெய்து 10 நிமிடங்களுக்கு முன்பு வந்து வரவேற்பு அல்லது கியோஸ்கில் செக்-இன் செய்யவும்.",
  cancelBooking: "முன்பதிவை ரத்து செய்",
  cancelledConfirm: "உங்கள் முன்பதிவு ரத்து செய்யப்பட்டு இடம் விடுவிக்கப்பட்டது.",
  notFoundCode: "கண்காணிப்புக் குறியீடு கிடைக்கவில்லை, காலாவதியானது அல்லது ரத்து செய்யப்பட்டது.",
  tvTitle: "OPD காத்திருப்பு அறைப் பலகை",
  tvNextUp: "அடுத்து",
  tvWaiting: "காத்திருப்பு",
  tvNoActive: "தற்போது செயல்பாட்டில் உள்ள கிளினிக்குகள் இல்லை.",
  tvPrivacyFooter: "டோக்கன் எண்கள் மட்டுமே — நோயாளி தனியுரிமை பாதுகாக்கப்படுகிறது.",
  tvRoom: "அறை",
  facilityCode: "மருத்துவமனை குறியீடு",
  loadSlots: "கிடைக்கும் நேரங்களைக் காட்டு",
};

export const PATIENT_ACCESS_DICT: Record<PatientLocale, PatientAccessStrings> = {
  en: EN,
  hi: HI,
  mr: MR,
  bn: BN,
  ta: TA,
};

export function getPatientStrings(locale: PatientLocale): PatientAccessStrings {
  return PATIENT_ACCESS_DICT[locale] ?? EN;
}
