/**
 * Centralized Patient-Access Localization Dictionary (ADR-030 / Slice D).
 * Extensible architecture: add regional locales (e.g., 'bho', 'bn', 'mr', 'ta')
 * without rewriting React components.
 *
 * NOTE: Hindi (`hi`) strings are DRAFT evaluation translations and MUST undergo
 * native-speaker & practicing-clinician review before any real hospital deployment.
 */

export type PatientLocale = "en" | "hi";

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
  brandTitle: "HIMSS OPD Patient Access",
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
  brandTitle: "HIMSS ओपीडी रोगी सेवा",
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

export const PATIENT_ACCESS_DICT: Record<PatientLocale, PatientAccessStrings> = {
  en: EN,
  hi: HI,
};

export function getPatientStrings(locale: PatientLocale): PatientAccessStrings {
  return PATIENT_ACCESS_DICT[locale] ?? EN;
}
