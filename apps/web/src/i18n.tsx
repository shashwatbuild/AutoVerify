import { createContext, ReactNode, useContext, useEffect, useState } from "react";
export type Language = "en" | "hi";
export const hindi: Record<string, string> = {
  "Back":"वापस", "Account":"अकाउंट", "Your garage":"आपकी कार", "YOUR VEHICLE":"आपकी कार", "Ready when":"जब आप तैयार हों", "you are.":"शुरू करें।", "Mobile":"मोबाइल", "Car":"कार", "Registration":"रजिस्ट्रेशन", "Policy":"पॉलिसी", "Guide language":"ऐप और गाइड की भाषा", "Voice guide":"आवाज़ से मार्गदर्शन", "Sign out":"साइन आउट", "Continue":"आगे बढ़ें", "Close":"बंद करें", "Language":"भाषा", "App text and voice":"ऐप का टेक्स्ट और आवाज़", "Selected":"चुनी गई", "Checklist":"तैयारी", "Before you start":"शुरू करने से पहले", "Tick each one once it's true.":"हर बात की पुष्टि करके टिक करें।", "Start inspection":"निरीक्षण शुरू करें", "Start self-inspection":"निरीक्षण शुरू करें", "Open camera":"कैमरा खोलें", "Opening camera…":"कैमरा खुल रहा है…", "Opening your camera…":"आपका कैमरा खुल रहा है…", "Preview next steps (demo, no car)":"अगले चरण देखें (डेमो)", "Preview inspection (no car needed)":"निरीक्षण का प्रीव्यू देखें", "Test login (demo)":"टेस्ट लॉगिन (डेमो)", "Get code":"कोड प्राप्त करें", "Sending…":"भेज रहे हैं…", "Your mobile number":"आपका मोबाइल नंबर", "Verify":"कोड की पुष्टि", "Your code":"आपका कोड", "Checking…":"जाँच हो रही है…", "Send a new code":"नया कोड भेजें", "See status":"स्थिति देखें", "Start over (demo)":"फिर से शुरू करें (डेमो)",
  "I have the car's RC and last year's policy in hand.":"मेरे पास कार की RC और पिछले साल की पॉलिसी है।", "I know where to find the chassis number on the car.":"मुझे पता है कि कार का चेसिस नंबर कहाँ है।", "My car is in clear sunlight, not under a tree or inside a garage, workshop, basement or parking lot.":"मेरी कार साफ़ धूप में है; पेड़, गैरेज, वर्कशॉप, बेसमेंट या पार्किंग के अंदर नहीं है।", "The windshield and windows are clean.":"विंडशील्ड और खिड़कियाँ साफ़ हैं।", "This is my car, or I have the owner's OK. I'm fine with AI helping to check the video. It stays private and is used only for this inspection.":"यह मेरी कार है या मालिक ने अनुमति दी है। वीडियो की जाँच में AI की सहायता के लिए मेरी सहमति है। वीडियो निजी रहेगा और केवल इस निरीक्षण के लिए इस्तेमाल होगा।",
  "YOU’VE GOT THIS":"हम हर कदम पर साथ हैं", "One easy step":"आसान चरण,", "at a time.":"एक-एक करके।", "A guided journey from your first walk-around to your final review.":"कार के चारों ओर रिकॉर्डिंग से अंतिम समीक्षा तक, हर चरण पर मार्गदर्शन।", "Walk once round your car":"कार के चारों ओर एक चक्कर लगाएँ", "About 30 seconds, one direction, phone sideways. I check the light and reflections first, and your phone's motion sensors keep you on track.":"फ़ोन को आड़ा रखें और एक दिशा में धीरे चलें। पहले रोशनी और चमक की जाँच होगी; फ़ोन के सेंसर भी मदद करेंगे।", "Record each required view":"हर ज़रूरी हिस्से का वीडियो बनाएँ", "Open the checklist and record a short video for each of the 12 SOP sections.":"चेकलिस्ट खोलें और SOP के सभी 12 हिस्सों के छोटे वीडियो बनाएँ।", "Submit and keep moving":"वीडियो भेजें और आगे बढ़ें", "AI checks each upload in the background. Findings and retake requests appear on that section.":"AI बैकग्राउंड में हर अपलोड की जाँच करेगा। नतीजे और दोबारा रिकॉर्ड करने के निर्देश उसी हिस्से पर दिखेंगे।", "Photos we'll ask for":"निरीक्षण के 12 दृश्य", "Each view has its own guidance. Review your recording before analyzing it.":"हर दृश्य के लिए अलग निर्देश हैं। AI जाँच से पहले रिकॉर्डिंग देख सकते हैं।",
  "Front":"सामने", "Front-left corner":"आगे का बायाँ कोना", "Left side":"बायाँ हिस्सा", "Rear-left corner":"पीछे का बायाँ कोना", "Rear":"पीछे", "Rear-right corner":"पीछे का दायाँ कोना", "Right side":"दायाँ हिस्सा", "Front-right corner":"आगे का दायाँ कोना", "Roof and windscreen":"छत और विंडशील्ड", "Odometer":"ओडोमीटर", "Dashboard":"डैशबोर्ड", "Chassis number":"चेसिस नंबर", "Engine bay":"इंजन का हिस्सा", "Bonnet and engine":"बोनट और इंजन", "Front left":"आगे बायाँ", "Left doors":"बाएँ दरवाज़े", "Back left":"पीछे बायाँ", "Back right":"पीछे दायाँ", "Right doors":"दाएँ दरवाज़े", "Front right":"आगे दायाँ", "Roof":"छत", "Chassis":"चेसिस", "Bonnet":"बोनट",
  "Record video":"वीडियो रिकॉर्ड करें", "Retake video":"दोबारा वीडियो बनाएँ", "Analyze with AI":"AI से जाँच करें", "Start recording":"रिकॉर्डिंग शुरू करें", "Stop & save video":"रोकें और वीडियो सहेजें", "Saving video…":"वीडियो सहेज रहे हैं…", "Try camera again":"कैमरा फिर खोलें", "Record 4–30 seconds. Hold steady. Audio is off.":"4–30 सेकंड रिकॉर्ड करें। फ़ोन स्थिर रखें। आवाज़ रिकॉर्ड नहीं होगी।", "Use sample recording (demo)":"सैंपल रिकॉर्डिंग इस्तेमाल करें (डेमो)", "Not recorded":"रिकॉर्ड नहीं हुआ", "Video saved · Ready to analyze":"वीडियो सहेजा गया · जाँच के लिए तैयार", "Uploading…":"अपलोड हो रहा है…", "Upload failed":"अपलोड नहीं हुआ", "Analyzing with AI…":"AI से जाँच हो रही है…", "Uploaded · Analysis queued":"अपलोड हो गया · जाँच की बारी का इंतज़ार", "Retake needed":"दोबारा रिकॉर्ड करें", "Analysis failed":"जाँच पूरी नहीं हुई", "Quality checked · Damage AI unavailable":"वीडियो की जाँच हुई · नुकसान की AI जाँच उपलब्ध नहीं", "Readability checked":"नंबर पढ़ने की जाँच पूरी", "Video quality checked":"वीडियो की गुणवत्ता की जाँच पूरी", "Analysis complete":"जाँच पूरी हुई", "Sample · Simulated result":"सैंपल · डेमो परिणाम", "Analysis details":"जाँच की जानकारी", "Review recording":"रिकॉर्डिंग देखें", "Retry upload & analysis":"अपलोड और जाँच फिर करें", "Retry AI analysis":"AI जाँच फिर करें", "AI findings are preliminary. Keep this page open until uploads finish.":"AI के नतीजे शुरुआती हैं। अपलोड पूरे होने तक यह पेज खुला रखें।", "Finish camera test":"कैमरा टेस्ट पूरा करें", "Continue to final submission":"अंतिम सबमिशन पर जाएँ", "Vehicle inspection":"कार का निरीक्षण", "Your car":"आपकी कार", "No damage candidate found in sampled frames. This does not confirm a damage-free vehicle.":"चुने गए फ़्रेम में नुकसान का संकेत नहीं मिला। इससे कार का नुकसान-मुक्त होना प्रमाणित नहीं होता।", "Camera test · No policy submission. Sample clips are labelled separately.":"कैमरा टेस्ट · पॉलिसी का निरीक्षण जमा नहीं होगा। सैंपल अलग चिन्हित हैं।", "Ready for your":"आपका अगला चरण", "self-inspection.":"कार का निरीक्षण।", "Local AI checks":"स्थानीय AI जाँच", "Private uploads":"निजी अपलोड", "Your scans,":"आपके सभी वीडियो,", "all in one place.":"एक ही जगह।", "Back to scans":"वीडियो सूची पर लौटें", "This camera test does not submit an insurance inspection. Your real AI results and sample results stay clearly labelled in the checklist.":"इस कैमरा टेस्ट से बीमा निरीक्षण जमा नहीं होगा। असली AI नतीजे और सैंपल नतीजे सूची में अलग चिन्हित रहेंगे।",
  "You’re offline":"आप ऑफ़लाइन हैं", "Keep this page open. Reconnect to upload or receive AI results.":"यह पेज खुला रखें। अपलोड या AI नतीजों के लिए इंटरनेट से फिर जुड़ें।", "Walk-around":"कार के चारों ओर", "Your scans":"आपके वीडियो", "Review":"समीक्षा", "Inspect your car.":"अपनी कार की जाँच करें।", "At your own pace.":"अपनी सुविधा से।", "GUIDED VEHICLE INSPECTION":"निर्देशों के साथ कार निरीक्षण", "A guided walk-around. A few short scans. Take care of your car, right from your phone.":"निर्देशों के साथ कार के चारों ओर घूमें और छोटे वीडियो बनाएँ। अपने फ़ोन से ही कार का निरीक्षण करें।", "Your personal guide":"हर चरण पर मार्गदर्शन", "A little help at every turn.":"हर मोड़ पर आपकी सहायता।", "AI in the background":"बैकग्राउंड में AI", "You keep moving. We keep checking.":"आप आगे बढ़ें। जाँच जारी रहेगी।", "Your car. Your privacy.":"आपकी कार। आपकी निजता।", "Evidence stays with your inspection.":"आपका डेटा केवल आपके निरीक्षण के लिए।", "Car Inspection":"कार का निरीक्षण", "Signed in with a link":"लिंक से साइन इन किया है", "Photo credits":"तस्वीरों का श्रेय", "Car Inspection · demo build":"कार निरीक्षण · डेमो", "Matched to your policy":"आपकी पॉलिसी का मॉडल", "Starts with a 360° walk-around of your car. I'll guide you out loud.":"शुरुआत कार के चारों ओर 360° रिकॉर्डिंग से होगी। आवाज़ में निर्देश मिलेंगे।", "Turn your phone sideways":"फ़ोन को आड़ा करें", "Continue in portrait":"सीधे फ़ोन के साथ आगे बढ़ें", "Camera is on":"कैमरा चालू है", "Done — continue (demo)":"हो गया — आगे बढ़ें (डेमो)", "Checking your surroundings":"आसपास की जाँच", "Then we scan your car":"फिर कार रिकॉर्ड करेंगे", "360° scan":"360° रिकॉर्डिंग", "Start 360":"360° शुरू करें", "Time of day":"दिन का समय", "Light":"रोशनी", "Reflections":"चमक", "Car in view":"कार दिख रही है", "Too dark":"बहुत अंधेरा", "Bright enough":"पर्याप्त रोशनी", "Looking…":"जाँच हो रही है…", "Tilt the phone":"फ़ोन थोड़ा झुकाएँ", "Clear":"साफ़", "Found":"दिख रही है", "Not found yet":"अभी नहीं दिख रही", "Stop the inspection?":"निरीक्षण रोकना है?", "Keep going":"जारी रखें", "Stop":"रोकें", "Your 360 scan and photos so far will be thrown away.":"अब तक की स्थानीय रिकॉर्डिंग और तस्वीरें हट जाएँगी।", "Mute guide":"आवाज़ बंद करें", "Enable voice guide":"आवाज़ चालू करें", "Account details":"अकाउंट की जानकारी", "Close account":"अकाउंट बंद करें", "Not linked to a policy":"किसी पॉलिसी से नहीं जुड़ा", "Inspection ready":"रिकॉर्डिंग की तैयारी पूरी", "12 views. One clear picture.":"12 दृश्य। कार की पूरी जानकारी।", "Start with any view. Record, review, then choose AI analysis. Your progress stays here while you move to the next view.":"किसी भी दृश्य से शुरू करें। रिकॉर्ड करें, वीडियो देखें और AI जाँच चुनें। अगले दृश्य की रिकॉर्डिंग के दौरान जाँच जारी रहेगी।", "Open scan checklist":"वीडियो चेकलिस्ट खोलें", "Preparing":"तैयारी", "Record":"रिकॉर्डिंग", "Analyze":"AI जाँच", "Complete":"पूरा", "Camera test":"कैमरा टेस्ट", "Camera and privacy":"कैमरा और निजता", "Only video is recorded. Audio is always off.":"केवल वीडियो रिकॉर्ड होता है। आवाज़ रिकॉर्ड नहीं होती।", "Possible":"संभावित", "Model confidence":"मॉडल का भरोसा", "dent":"डेंट", "scratch":"खरोंच", "crack":"दरार", "shattered glass":"टूटा काँच", "broken lamp":"टूटी लाइट", "flat tire":"पंक्चर टायर", "frames analyzed. Confidence is not measured accuracy. A reviewer confirms findings.":"फ़्रेम की जाँच हुई। मॉडल का भरोसा प्रमाणित सटीकता नहीं है। नतीजों की पुष्टि समीक्षक करेगा।", "of":"में से", "checked":"जाँचे गए", "analyzing":"की जाँच जारी है", "guided views":"निर्देशित दृश्य", "Record each required view, then analyze it with AI.":"हर ज़रूरी दृश्य रिकॉर्ड करें, फिर AI से जाँच करें।", "Record the":"कुल", "required views. Choose Analyze with AI after each recording, then carry on while we check it.":"ज़रूरी दृश्य रिकॉर्ड करें। हर रिकॉर्डिंग के बाद AI जाँच चुनें और अगले दृश्य पर बढ़ें।"
};
Object.assign(hindi, {
  "Impact estimates are visual. A reviewer confirms the assessment.": "प्रभाव का अनुमान तस्वीरों पर आधारित है। समीक्षक इसकी पुष्टि करेगा।",
  "Severity overview": "गंभीरता का सार",
  "Highest estimated impact": "सबसे अधिक अनुमानित प्रभाव",
  "No severity estimates available": "गंभीरता का अनुमान उपलब्ध नहीं है",
  "Identity and readings": "पहचान और रीडिंग",
  "Review your photos": "अपनी तस्वीरें देखें",
  "Photo review progress": "तस्वीरों की समीक्षा की प्रगति",
  "Check that the numbers are readable": "जाँचें कि नंबर साफ़ पढ़े जा सकते हैं",
  "No issue flagged in this view": "इस दृश्य में कोई समस्या चिह्नित नहीं हुई",
  "Can you see this damage?": "क्या आपको यह नुकसान दिख रहा है?",
  "Are the numbers clear?": "क्या नंबर साफ़ हैं?",
  "Review this view": "इस दृश्य को देखें",
  "Confirm the marked finding or flag it for review.": "चिह्नित नुकसान की पुष्टि करें या समीक्षा के लिए बताएँ।",
  "Check the number and surrounding area before continuing.": "आगे बढ़ने से पहले नंबर और आसपास का हिस्सा देखें।",
  "Check the photo, then continue to the next view.": "तस्वीर देखें, फिर अगले दृश्य पर जाएँ।",
  "Your inspection at a glance": "आपका निरीक्षण एक नज़र में",
  "Photos, findings and the parts to review": "तस्वीरें, नतीजे और जाँचने वाले हिस्से",
  "Views reviewed": "देखे गए दृश्य",
  "View report": "रिपोर्ट देखें",
  "No damage findings were flagged in these photos.": "इन तस्वीरों में नुकसान चिह्नित नहीं हुआ।",
  "Inspection report sections": "निरीक्षण रिपोर्ट के भाग",
  "Inspection summary": "निरीक्षण का सार",
  "Inspection": "निरीक्षण",
  "Additional": "अतिरिक्त",
  "Swipe or tap": "स्वाइप या टैप करें",
  "Capture starts in landscape. If the screen does not rotate, turn off portrait orientation lock.": "कैप्चर के लिए फोन आड़ा रखें। स्क्रीन न घूमे तो पोर्ट्रेट ओरिएंटेशन लॉक बंद करें।",
  "Auto-capture": "अपने आप फोटो",
  "Photos captured": "तस्वीरें ली गईं",
  "saved": "सेव",
  "Movement sensors unavailable · evidence needs review": "मूवमेंट सेंसर उपलब्ध नहीं हैं · सबूत की समीक्षा ज़रूरी है",
  "Open the secure inspection link to enable movement checks": "मूवमेंट जाँच के लिए सुरक्षित निरीक्षण लिंक खोलें",
  "Movement access denied · allow access to check direction": "मूवमेंट की अनुमति नहीं मिली · दिशा जाँचने के लिए अनुमति दें",
  "Movement access needed · direction checks unavailable": "मूवमेंट की अनुमति चाहिए · दिशा की जाँच उपलब्ध नहीं है",
  "Enable movement": "मूवमेंट चालू करें",
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई",
  "Processing complete · Evidence needs review": "प्रोसेसिंग पूरी हुई · प्रमाण की समीक्षा बाकी है",
  "Recordings processed · Final evidence review pending": "रिकॉर्डिंग प्रोसेस हुई · प्रमाण की अंतिम समीक्षा बाकी है",
  "Recordings processed. Final evidence review is still required.": "रिकॉर्डिंग प्रोसेस हुई। प्रमाण की अंतिम समीक्षा अभी बाकी है।",
  "We will process the recordings and show possible findings. Unclear or unsupported checks need a reviewer.": "रिकॉर्डिंग प्रोसेस करके संभावित नतीजे दिखाए जाएँगे। अस्पष्ट या असमर्थित जाँच की समीक्षा एक व्यक्ति करेगा।",
  "Processing the recordings and checking available evidence. This takes a moment.": "रिकॉर्डिंग और उपलब्ध प्रमाण की जाँच हो रही है। थोड़ा समय लगेगा।",
  "Recordings processed": "रिकॉर्डिंग प्रोसेस हुई", "Processed": "प्रोसेस हुआ",
  "Final evidence review is still required. No detection does not mean a damage-free vehicle.": "प्रमाण की अंतिम समीक्षा अभी बाकी है। कुछ नहीं मिलने का अर्थ नुकसान रहित वाहन नहीं है।"
});
export function translate(text: string, language: Language) { return language === "hi" ? (hindi[text] ?? text) : text; }
const Context = createContext<{ language: Language; setLanguage: (value: Language) => void }>({ language: "en", setLanguage: () => {} });
export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState<Language>(() => { try { return localStorage.getItem("inspection-language") === "hi" ? "hi" : "en"; } catch { return "en"; } });
  useEffect(() => { document.documentElement.lang = language; try { localStorage.setItem("inspection-language", language); } catch { /* optional */ } }, [language]);
  return <Context.Provider value={{ language, setLanguage }}>{children}</Context.Provider>;
}
export function useLanguage() { const { language, setLanguage } = useContext(Context); return { language, setLanguage, t: (text: string) => translate(text, language) }; }

Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई",
  "views. One clear picture.": "दृश्य। कार की पूरी जानकारी।",
  "Recording interrupted. Please record this view again.": "रिकॉर्डिंग रुक गई। यह दृश्य फिर रिकॉर्ड करें।",
  "Keep recording for at least 4 seconds.": "कम से कम 4 सेकंड रिकॉर्ड करें।",
  "Recording interrupted. Record this view again before analyzing.": "रिकॉर्डिंग रुक गई। जाँच से पहले यह दृश्य फिर रिकॉर्ड करें।",
  "Sample: rear plate is blurry. Retake this view.": "सैंपल: पीछे की नंबर प्लेट धुंधली है। यह दृश्य फिर रिकॉर्ड करें।",
  "It's too dark. Move into open daylight.": "बहुत अंधेरा है। खुली धूप में जाएँ।",
  "It isn't sharp. Hold the phone still and let it focus.": "वीडियो साफ़ नहीं है। फ़ोन स्थिर रखकर फ़ोकस होने दें।",
  "I can't read the number plate. Make sure the whole plate is in view and sharp.": "नंबर प्लेट नहीं पढ़ पा रहे हैं। पूरी प्लेट साफ़ और फ़ोकस में दिखाएँ।",
  "I can't read the chassis number. Come closer and keep the engraved number sharp.": "चेसिस नंबर नहीं पढ़ पा रहे हैं। पास जाकर खुदा हुआ नंबर साफ़ दिखाएँ।",
  "I can't read the kilometres. Come closer to the dial and tilt the phone so there is no reflection.": "किलोमीटर नहीं पढ़ पा रहे हैं। मीटर के पास जाएँ और चमक हटाने के लिए फ़ोन झुकाएँ।",
  "Record a steady video between 4 and 30 seconds.": "4 से 30 सेकंड का स्थिर वीडियो रिकॉर्ड करें।",
  "Analysis could not finish. Retry analysis; your upload is saved.": "जाँच पूरी नहीं हुई। अपलोड सहेजा गया है; जाँच फिर शुरू करें।",
  "Camera access was blocked. Allow the camera for this site in your browser settings, then tap Try again.": "कैमरे की अनुमति नहीं है। ब्राउज़र की सेटिंग में इस साइट को कैमरे की अनुमति दें और फिर कोशिश करें।",
  "No rear camera was found on this device.": "इस डिवाइस पर पीछे का कैमरा नहीं मिला।",
  "The camera is in use by another app. Close it and try again.": "कोई दूसरा ऐप कैमरा इस्तेमाल कर रहा है। उसे बंद करके फिर कोशिश करें।",
  "The camera needs a secure (HTTPS) page.": "कैमरे के लिए सुरक्षित HTTPS पेज ज़रूरी है।",
  "Could not start the camera test. Try again.": "कैमरा टेस्ट शुरू नहीं हुआ। फिर कोशिश करें।",
  "Could not retry. Check your connection.": "फिर कोशिश नहीं हो सकी। इंटरनेट कनेक्शन जाँचें।",
  "Try again": "फिर कोशिश करें", "This link can't be opened": "यह लिंक नहीं खुल सकता", "Something went wrong": "कुछ गड़बड़ हुई", "Please try again.": "कृपया फिर कोशिश करें।",
  "All captured": "सभी दृश्य रिकॉर्ड हो गए", "Almost there": "कुछ ही दृश्य बाकी हैं", "Every photo is clear. Ready to send.": "रिकॉर्डिंग भेजने के लिए तैयार है।", "Missing": "बाकी है", "Watch my video": "मेरा वीडियो देखें", "Try sending again": "फिर भेजें", "Send for checking": "जाँच के लिए भेजें", "Sending it safely": "सुरक्षित रूप से भेज रहे हैं", "Checking your car": "आपकी कार की जाँच हो रही है", "Status": "स्थिति", "Back to my policy": "मेरी पॉलिसी पर लौटें"
});
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई",
  "Mobile number":"मोबाइल नंबर", "Enter your code":"अपना कोड दर्ज करें", "We sent a 6-digit code to +91":"6 अंकों का कोड भेजा गया है: +91", "Demo mode. Your code is":"डेमो मोड। आपका कोड है", "For the full-screen app: tap":"फ़ुल-स्क्रीन ऐप के लिए", "Share":"शेयर", ", then":"पर टैप करें, फिर", "Add to Home Screen":"होम स्क्रीन पर जोड़ें", "your car":"आपकी कार", "Photos from Wikimedia Commons under the licenses shown. They show a typical car of your model; the colour may differ from yours.":"तस्वीरें Wikimedia Commons से दिए गए लाइसेंस के अंतर्गत हैं। ये मॉडल की उदाहरण तस्वीरें हैं; आपकी कार का रंग अलग हो सकता है।", "It's too dark right now":"अभी बहुत अंधेरा है", "Your phone says it's":"आपके फ़ोन के अनुसार समय है", ". This inspection needs good daylight, so please come back between":"। निरीक्षण के लिए दिन की रोशनी ज़रूरी है। कृपया इस समय के बीच आएँ:", "and":"और", "Continue anyway (demo)":"फिर भी आगे बढ़ें (डेमो)", "OK":"ठीक है", "I'll check your surroundings as soon as you do. If your iPhone has rotation lock on, switch it off in Control Centre.":"फ़ोन घुमाने पर आसपास की जाँच शुरू होगी। iPhone का रोटेशन लॉक चालू है तो कंट्रोल सेंटर से बंद करें।", "I'll start as soon as you do. If your iPhone has rotation lock on, switch it off in Control Centre.":"फ़ोन घुमाते ही शुरू होगा। iPhone का रोटेशन लॉक कंट्रोल सेंटर से बंद करें।", "All green. Send for checking":"जाँच के लिए भेजें", "Send what I have":"अभी तक की रिकॉर्डिंग भेजें", "Stop the video check?":"वीडियो जाँच रोकनी है?", "Your recording so far will be thrown away.":"अब तक की स्थानीय रिकॉर्डिंग हटा दी जाएगी।", "Retake":"दोबारा रिकॉर्ड करें", "Can't get this one":"यह दृश्य रिकॉर्ड नहीं हो पा रहा", "Next":"अगला", "Sending it over":"रिकॉर्डिंग भेज रहे हैं", "See your car in 360°":"अपनी कार 360° में देखें", "Turn it with your finger, from your own photos.":"अपनी तस्वीरों से बना दृश्य उँगली से घुमाएँ।", "Loading your photos…":"आपकी तस्वीरें लोड हो रही हैं…", "What we noticed":"जाँच में क्या मिला", "A first look from your photos. A person confirms it before anything changes.":"यह शुरुआती जाँच है। आगे की कार्रवाई से पहले समीक्षक पुष्टि करेगा।", "We saw this in your photo of":"यह संकेत इस हिस्से की तस्वीर में मिला:", "Hatchback":"हैचबैक", "Sedan":"सेडान", "SUV":"एसयूवी", "White":"सफ़ेद", "Grey":"ग्रे", "Gray":"ग्रे", "Black":"काला", "Silver":"सिल्वर", "Red":"लाल", "Blue":"नीला"
});
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई", "Made for your peace of mind":"आसान निरीक्षण, मन की शांति", "Your car, your scan":"आपकी कार, आपकी रिकॉर्डिंग", "Captured in your walk-around":"आपकी 360° रिकॉर्डिंग से", "Illustrative":"उदाहरण तस्वीर", "Your recorded car":"आपकी रिकॉर्ड की गई कार", "Illustrative car photograph":"कार की उदाहरण तस्वीर" });
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई",
  "360° walk-around saved": "360° वॉक-अराउंड सेव हो गया", "Now, a closer look.": "अब ज़रा नज़दीक से देखें।", "Found your car": "आपकी गाड़ी मिल गई", "Change": "बदलें", "Verified": "वेरिफाई हो गया", "Opening your car…": "आपकी गाड़ी खुल रही है…", "Signing in for": "इनके लिए साइन इन", "6-digit code": "6 अंकों का कोड", "Tap to fill": "भरने के लिए दबाएँ", "Verify and continue": "वेरिफाई करें और आगे बढ़ें", "Send a new code in": "नया कोड भेजें", "Owner": "मालिक", "No inspection is linked to this number.": "इस नंबर से कोई इंस्पेक्शन जुड़ा नहीं है।", "First you'll see where to stand. Then one short video, and I'll guide you out loud.": "पहले आपको दिखेगा कि कहाँ खड़े होना है। फिर एक छोटा वीडियो, और मैं बोलकर गाइड करूँगा।",
  "We read your walk-around. Next, take a few close and far shots so we can confirm every part.": "हमने आपका वॉक-अराउंड देख लिया। अब हर हिस्से की पुष्टि के लिए कुछ पास और दूर की शॉट लें।",
  "360° walk-around": "360° वॉक-अराउंड", "Recorded and saved": "रिकॉर्ड होकर सेव", "Close and far shots": "पास और दूर की शॉट", "views": "दृश्य", "about a minute each": "हर एक लगभग एक मिनट",
  "Review and send": "जाँचें और भेजें", "We check everything for you": "बाकी सब हम जाँच लेंगे", "Close shot": "पास की शॉट", "Far shot": "दूर की शॉट", "About one metre from the part": "हिस्से से लगभग एक मीटर दूर",
  "Step back so the whole side fits": "इतना पीछे हटें कि पूरा साइड दिखे", "Start close and far shots": "पास और दूर की शॉट शुरू करें",
});
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई",
  "All views checked": "सभी दृश्य जाँच लिए गए", "checked by AI": "AI से जाँचे गए", "You can submit now": "अब आप जमा कर सकते हैं", "Record each view, then analyze it": "हर दृश्य रिकॉर्ड करें, फिर AI से जाँचें",
  "Every view has been checked by AI": "हर दृश्य की AI जाँच पूरी हुई", "Analyzing": "जाँच हो रही है", "Keep this page open": "यह पेज खुला रखें", "views left before you can submit": "दृश्य बाकी हैं, उसके बाद जमा होगा", "Submit inspection": "निरीक्षण जमा करें",
});
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई",
  "View": "दृश्य", "of": "/", "FRONT": "आगे", "REAR": "पीछे", "LEFT": "बायाँ", "RIGHT": "दायाँ", "Okay, got it": "ठीक है, समझ गया", "Show where to stand": "कहाँ खड़े होना है, दिखाएँ",
  "Stand in front of the car": "कार के सामने खड़े हों", "Stand at the front-left corner": "आगे के बाएँ कोने पर खड़े हों", "Stand beside the left of the car": "कार के बायीं तरफ खड़े हों",
  "Stand at the rear-left corner": "पीछे के बाएँ कोने पर खड़े हों", "Stand behind the car": "कार के पीछे खड़े हों", "Stand at the rear-right corner": "पीछे के दाएँ कोने पर खड़े हों",
  "Stand beside the right of the car": "कार के दायीं तरफ खड़े हों", "Stand at the front-right corner": "आगे के दाएँ कोने पर खड़े हों", "Stand a little away, camera held high": "थोड़ा दूर खड़े हों, कैमरा ऊँचा रखें",
  "Sit in the driver's seat": "ड्राइवर की सीट पर बैठें", "Stand at the front, bonnet side": "आगे बोनट की तरफ खड़े हों", "Stand in front, bonnet open": "आगे खड़े हों, बोनट खुला रखें",
});
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई",
  "You stand here": "आप यहाँ खड़े हों", "Record this": "यह रिकॉर्ड करें", "Fine if in frame": "फ्रेम में आए तो ठीक", "One video should show": "एक ही वीडियो में दिखना चाहिए",
  "Bumper and grille": "बंपर और ग्रिल", "Both headlamps": "दोनों हेडलैंप", "Number plate": "नंबर प्लेट", "Front bumper corner": "आगे के बंपर का कोना", "Left headlamp": "बायाँ हेडलैंप", "Left front door": "बायाँ अगला दरवाज़ा",
  "Both left doors": "बायीं तरफ के दोनों दरवाज़े", "Left mirror": "बायाँ शीशा", "Whole body line, front to rear": "आगे से पीछे तक पूरी बॉडी लाइन", "Rear bumper corner": "पीछे के बंपर का कोना", "Left tail lamp": "बायीं टेल लैंप", "Left rear door": "बायाँ पिछला दरवाज़ा",
  "Boot and bumper": "डिक्की और बंपर", "Both tail lamps": "दोनों टेल लैंप", "Right tail lamp": "दायीं टेल लैंप", "Right rear door": "दायाँ पिछला दरवाज़ा", "Both right doors": "दायीं तरफ के दोनों दरवाज़े", "Right mirror": "दायाँ शीशा", "Right headlamp": "दायाँ हेडलैंप", "Right front door": "दायाँ अगला दरवाज़ा",
  "Roof": "छत", "Windscreen": "विंडस्क्रीन", "Rear glass": "पीछे का शीशा", "Instrument cluster": "इंस्ट्रूमेंट क्लस्टर", "Reading clearly visible": "रीडिंग साफ़ दिखे", "Engraved chassis number": "खुदा हुआ चेसिस नंबर", "Every digit readable": "हर अंक पढ़ने लायक",
  "Open bonnet": "खुला बोनट", "Whole engine area": "पूरा इंजन वाला हिस्सा", "Battery and fluid caps": "बैटरी और ढक्कन",
  "The bonnet top may be in the frame, that is fine. The engine bay is a separate view at the end.": "बोनट का ऊपरी हिस्सा फ्रेम में आ जाए तो ठीक है। इंजन वाला हिस्सा अंत में अलग दृश्य है।",
  "Stay at the corner. The full side comes next.": "कोने पर ही रहें। पूरा साइड अगले दृश्य में है।", "Walk slowly along the car, keep the whole side in the frame.": "कार के साथ धीरे-धीरे चलें, पूरा साइड फ्रेम में रखें।",
  "Only from a safe, raised spot. Never climb on the car.": "सिर्फ़ सुरक्षित ऊँची जगह से। कार पर न चढ़ें।", "Ignition on, car parked.": "इग्निशन चालू, कार खड़ी रहे।", "Open the bonnet only if it is safe.": "बोनट तभी खोलें जब सुरक्षित हो।",
});
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई",
  "I cannot see the car. Point the camera at the car": "मुझे कार नहीं दिख रही। कैमरा कार की तरफ़ करें", "Step closer so the car fills the frame": "थोड़ा पास आएँ ताकि कार फ्रेम में भर जाए", "Show the whole side of the car": "कार का पूरा साइड दिखाएँ",
  "Stand square to the car, so the end fills the frame": "कार के ठीक सामने सीधे खड़े हों, ताकि वह हिस्सा फ्रेम भर दे", "Stand at the corner so you see the end and the side": "कोने पर खड़े हों ताकि कार का सिरा और साइड दोनों दिखें",
  "You look to be at the": "लगता है आप यहाँ हैं:", "Walk to the": "यहाँ जाएँ:", "Checking the view…": "दृश्य जाँच रहे हैं…", "Right view": "सही दृश्य", "Check skipped": "जाँच छोड़ी गई", "It is the right view. Record anyway": "यह सही दृश्य है। फिर भी रिकॉर्ड करें",
  "front": "आगे का हिस्सा", "rear": "पीछे का हिस्सा", "left side": "बायाँ साइड", "right side": "दायाँ साइड", "front-left corner": "आगे का बायाँ कोना", "front-right corner": "आगे का दायाँ कोना", "rear-left corner": "पीछे का बायाँ कोना", "rear-right corner": "पीछे का दायाँ कोना",
});
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई",
  "It is very dark. Switch on a light or use the phone torch.": "बहुत अंधेरा है। लाइट जलाएँ या फ़ोन की टॉर्च इस्तेमाल करें।", "It is very dark. Move into open daylight.": "बहुत अंधेरा है। खुली रोशनी में जाएँ।",
  "There is a reflection. Tilt the phone, or move so the sky is not mirrored in the glass.": "चमक या परछाईं दिख रही है। फ़ोन को थोड़ा तिरछा करें, या ऐसे खड़े हों कि आसमान शीशे में न दिखे।", "Good light": "रोशनी ठीक है",
  "Not sharp yet. Hold still and let the camera focus.": "अभी साफ़ नहीं है। रुकें और कैमरे को फ़ोकस करने दें।",
});
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई",
  "Step a little closer": "थोड़ा और पास आएँ", "Step back a little": "थोड़ा पीछे हटें", "Turn the phone a little to the right": "फ़ोन को थोड़ा दाईं तरफ़ घुमाएँ", "Turn the phone a little to the left": "फ़ोन को थोड़ा बाईं तरफ़ घुमाएँ",
  "Tilt the phone down a little": "फ़ोन को थोड़ा नीचे झुकाएँ", "Tilt the phone up a little": "फ़ोन को थोड़ा ऊपर उठाएँ",
});
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई",
  "car-check-unavailable": "इस फ़ोन पर कार की जाँच नहीं चल रही। कैमरा कार की तरफ़ रखें, फिर नीचे दिए बटन से रिकॉर्ड करें।",
});
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई",
  "All good. Tap Start recording.": "सब ठीक है। रिकॉर्डिंग शुरू करें दबाएँ।", "Recording started. Hold steady and move slowly.": "रिकॉर्डिंग शुरू हो गई। फ़ोन स्थिर रखें और धीरे-धीरे चलें।",
  "Video saved.": "वीडियो सेव हो गया।", "Next:": "अगला:", "Tap Record video.": "वीडियो रिकॉर्ड करें दबाएँ।", "All views are recorded. Press Analyze with AI on each one.": "सभी दृश्य रिकॉर्ड हो गए। हर एक पर AI से जाँचें दबाएँ।",
  "Every view has been checked. You can submit your inspection now.": "हर दृश्य की जाँच हो गई। अब आप निरीक्षण जमा कर सकते हैं।",
});
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई",
  "Vehicle not detected": "कार नहीं मिली", "Point the camera at the car": "कैमरा कार की तरफ़ करें", "Vehicle not detected. Bring the car back into the frame.": "कार नहीं मिली। कार को फिर से फ्रेम में लाएँ।",
  "The car was not in view for much of this video. Please record this view again.": "इस वीडियो में ज़्यादातर समय कार दिखाई नहीं दी। कृपया यह दृश्य फिर से रिकॉर्ड करें।",
});
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई",
  "Ready": "तैयार", "Almost there. Hold still": "लगभग तैयार। फ़ोन स्थिर रखें",
});
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई",
  "Please show the real car, not a screen or a photo": "कृपया असली कार दिखाएँ, स्क्रीन या फ़ोटो नहीं।", "We could not verify this video. Please record the car itself again.": "हम इस वीडियो की पुष्टि नहीं कर सके। कृपया कार को सीधे रिकॉर्ड करें।",
});
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई",
  "Start guided recording": "गाइडेड रिकॉर्डिंग शुरू करें", "Record views one by one instead": "इसके बजाय एक-एक दृश्य रिकॉर्ड करें", "Step": "चरण", "Done.": "हो गया।", "Reading the number…": "नंबर पढ़ रहे हैं…", "Good. Hold on, starting…": "बढ़िया। रुकें, शुरू हो रहा है…",
  "Recording. Move slowly and keep it steady.": "रिकॉर्डिंग चालू है। धीरे चलें और फ़ोन स्थिर रखें।", "Hold the phone in your hands and move naturally. Please try this view again.": "फ़ोन हाथ में पकड़ें और सामान्य रूप से चलें। कृपया यह दृश्य फिर से करें।",
  "The picture is not changing as you move. Please try this view again.": "चलने पर तस्वीर नहीं बदल रही। कृपया यह दृश्य फिर से करें।", "Keep the car in view and hold steady. Please try this view again.": "कार को फ्रेम में रखें और फ़ोन स्थिर रखें। कृपया यह दृश्य फिर से करें।",
  "All views are recorded. We will check them now.": "सभी दृश्य रिकॉर्ड हो गए। अब हम उनकी जाँच करेंगे।",
});
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई",
  "Quick check": "जल्दी जाँच", "Quick check before we start": "शुरू करने से पहले जल्दी जाँच", "Turn your phone sideways": "फ़ोन को आड़ा (लैंडस्केप) करें", "Continue in portrait": "सीधे फ़ोन में ही जारी रखें", "If your iPhone has rotation lock on, switch it off in Control Centre.": "अगर iPhone में रोटेशन लॉक चालू है, तो कंट्रोल सेंटर से बंद करें।",
  "Phone sideways": "फ़ोन आड़ा", "Daytime": "दिन का समय", "Car in view": "कार फ्रेम में", "Bright enough": "काफ़ी रोशनी", "No shade on the car": "कार पर छाया नहीं", "Clear picture, no glare": "साफ़ तस्वीर, चमक नहीं",
  "Stand a few steps back and point the camera at the car.": "कुछ कदम पीछे खड़े हों और कैमरा कार की तरफ़ करें।", "There is shade on the car. Move so the whole car is evenly lit, in open daylight.": "कार पर छाया है। ऐसे खड़े हों कि पूरी कार पर बराबर रोशनी पड़े।",
  "The light looks fine. Continue": "रोशनी ठीक लग रही है। आगे बढ़ें", "All clear. Starting now.": "सब ठीक है। अब शुरू करते हैं।", "Hold still and let the camera focus.": "रुकें और कैमरे को फ़ोकस करने दें।",
  "This inspection needs daylight. Please come back between": "इस निरीक्षण के लिए दिन की रोशनी चाहिए। कृपया इनके बीच आएँ:",
});
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई",
  "Walk to your right, round the car": "कार के चारों तरफ़ अपनी दाईं ओर चलें", "Walk to your left, round the car": "कार के चारों तरफ़ अपनी बाईं ओर चलें", "Walk slowly this way": "इसी तरफ़ धीरे-धीरे चलें",
});
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई",
  "Fit the number inside the box on the screen.": "नंबर को स्क्रीन के डिब्बे के अंदर रखें।", "Fit the chassis number inside the box": "चेसिस नंबर को डिब्बे के अंदर रखें", "Fit the odometer inside the box": "ओडोमीटर को डिब्बे के अंदर रखें",
  "Number read. Hold steady.": "नंबर पढ़ लिया। फ़ोन स्थिर रखें।", "Not readable yet.": "अभी पढ़ा नहीं जा रहा।", "Could not check right now. Trying again…": "अभी जाँच नहीं हो पाई। फिर कोशिश कर रहे हैं…", "I can see it clearly. Continue anyway": "मुझे साफ़ दिख रहा है। फिर भी आगे बढ़ें",
  "I can't read the chassis number. Come closer and keep the engraved number sharp.": "मैं चेसिस नंबर पढ़ नहीं पा रही। पास आएँ और खुदा हुआ नंबर साफ़ रखें।", "I can't read the kilometres. Come closer to the dial and tilt the phone so there is no reflection.": "मैं किलोमीटर पढ़ नहीं पा रही। डायल के पास आएँ और फ़ोन थोड़ा तिरछा करें ताकि चमक न आए।",
  "It isn't sharp. Hold the phone still and let it focus.": "साफ़ नहीं है। फ़ोन स्थिर रखें और फ़ोकस होने दें।", "It's too dark. Move into open daylight.": "बहुत अंधेरा है। खुली रोशनी में जाएँ।",
});
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई",
  "Almost done": "लगभग हो गया", "Recording complete": "रिकॉर्डिंग पूरी हुई", "view still to record": "दृश्य अभी रिकॉर्ड करना बाकी", "views still to record": "दृश्य अभी रिकॉर्ड करने बाकी", "views recorded": "दृश्य रिकॉर्ड हुए",
  "Record the missing views, then let the AI Inspector check your car.": "बाकी दृश्य रिकॉर्ड करें, फिर AI इंस्पेक्टर को कार जाँचने दें।", "Now the AI Inspector will check every view for scratches, dents and other damage.": "अब AI इंस्पेक्टर हर दृश्य में खरोंच, डेंट और दूसरे नुकसान की जाँच करेगा।",
  "Record the missing views": "बाकी दृश्य रिकॉर्ड करें", "Analyze with AI Inspector": "AI इंस्पेक्टर से जाँचें", "See all views": "सभी दृश्य देखें", "AI Inspector is checking your car": "AI इंस्पेक्टर आपकी कार जाँच रहा है",
  "Looking at every view for scratches, dents and other damage. This takes a moment.": "हर दृश्य में खरोंच, डेंट और दूसरे नुकसान देख रहा है। थोड़ा समय लगेगा।", "Checked": "जाँचा गया", "Retake needed": "फिर से रिकॉर्ड करें",
  "We noticed": "हमें दिखा", "possible issue": "संभावित समस्या", "possible issues": "संभावित समस्याएँ", "Here is where.": "यह रही जगह।", "No damage found": "कोई नुकसान नहीं मिला", "Some views need a retake": "कुछ दृश्य फिर से चाहिए",
  "Here is where. A person will look at each one before anything is decided.": "यह रही जगह। कुछ भी तय होने से पहले एक व्यक्ति हर एक को देखेगा।", "in the views we checked. This does not confirm the car is free of damage.": "जिन दृश्यों की जाँच हुई उनमें। इससे यह पक्का नहीं होता कि कार में कोई नुकसान नहीं है।",
  "No damage found in the views we checked.": "जाँचे गए दृश्यों में कोई नुकसान नहीं मिला।", "Possible": "संभावित", "view needs a retake": "दृश्य फिर से चाहिए", "views need a retake": "दृश्य फिर से चाहिए", "Retake": "फिर से", "Please record this view again.": "कृपया यह दृश्य फिर से रिकॉर्ड करें।",
  "Retake the views above to continue": "आगे बढ़ने के लिए ऊपर के दृश्य फिर से रिकॉर्ड करें", "Please retake": "कृपया फिर से करें", "view": "दृश्य", "views": "दृश्य",
});
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई",
  "It is": "अभी समय है", "Continue anyway (camera test only)": "फिर भी आगे बढ़ें (सिर्फ़ कैमरा टेस्ट)", "Continue anyway": "फिर भी आगे बढ़ें",
});
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई",
  "Hold your phone sideways": "फ़ोन को आड़ा पकड़ें", "Rotation lock is on. Switch it off in Control Centre.": "रोटेशन लॉक चालू है। कंट्रोल सेंटर से बंद करें।",
});
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई",
  "Capture": "कैप्चर", "Use this view anyway": "इसी दृश्य से आगे बढ़ें",
});
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई",
  "Tap to capture": "कैप्चर करने के लिए दबाएँ",
});
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई",
  "You are going the wrong way. Walk to your right, round the car.": "आप उल्टी दिशा में जा रहे हैं। कार के चारों तरफ़ अपनी दाईं ओर चलें।", "Tap to record": "रिकॉर्ड करने के लिए दबाएँ", "Waiting for the right view": "सही दृश्य का इंतज़ार", "Recording": "रिकॉर्डिंग",
});
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई",
  "Night test (testing only)": "रात में टेस्ट (सिर्फ़ जाँच के लिए)",
});
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई",
  "Capturing…": "कैप्चर हो रहा है…",
});
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई",
  "Your route": "आपका रास्ता", "Your walk-around": "आपका वॉक-अराउंड", "about 3 minutes": "लगभग 3 मिनट", "Walk round the car to your right, one view after another.": "कार के चारों तरफ़ अपनी दाईं ओर चलें, एक के बाद एक दृश्य।", "Map of the views around the car": "कार के चारों तरफ़ दृश्यों का नक्शा",
  "Part on the car": "कार पर हिस्सा", "Got it. Start": "समझ गया। शुरू करें",
  "The engraved number. Look at the door pillar sticker, the metal wall under the bonnet, or the base of the windscreen on the driver's side.": "खुदा हुआ नंबर। दरवाज़े के खंभे का स्टिकर, बोनट के नीचे की धातु की दीवार, या ड्राइवर की तरफ़ विंडस्क्रीन के नीचे देखें।",
  "Switch the ignition on. The kilometres show on the dial behind the steering wheel.": "इग्निशन चालू करें। किलोमीटर स्टीयरिंग के पीछे के डायल पर दिखते हैं।", "Open the bonnet only if it is safe. Show the whole engine area.": "बोनट तभी खोलें जब सुरक्षित हो। पूरा इंजन वाला हिस्सा दिखाएँ।",
  "From a safe, raised spot, show the roof, the windscreen and the rear glass. Never climb on the car.": "सुरक्षित ऊँची जगह से छत, विंडस्क्रीन और पीछे का शीशा दिखाएँ। कार पर कभी न चढ़ें।",
  "Usually on the door pillar sticker, the metal wall under the bonnet, or the base of the windscreen on the driver's side.": "आमतौर पर दरवाज़े के खंभे के स्टिकर पर, बोनट के नीचे की धातु की दीवार पर, या ड्राइवर की तरफ़ विंडस्क्रीन के नीचे।",
});
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई",
  "Tap a number to see what to shoot there.": "वहाँ क्या शूट करना है, देखने के लिए नंबर दबाएँ।", "See all": "सभी", "steps": "चरण देखें", "Hide all steps": "सभी चरण छुपाएँ",
});
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई",
  "Follow your route round the car": "कार के चारों तरफ़ अपने रास्ते पर चलें", "You see a map first. Then walk round the car to your right, one view after another. Arrows and voice guide you.": "पहले नक्शा दिखेगा। फिर कार के चारों तरफ़ अपनी दाईं ओर चलें, एक के बाद एक दृश्य। तीर और आवाज़ आपको रास्ता दिखाएँगे।",
  "One take, I do the rest": "एक ही बार में, बाकी मैं संभालूँगी", "Each view starts by itself once the picture is right. The chassis number and the odometer you capture with a tap.": "तस्वीर सही होते ही हर दृश्य अपने आप शुरू होता है। चेसिस नंबर और ओडोमीटर आप एक टैप से कैप्चर करें।",
  "AI Inspector, then submit": "AI इंस्पेक्टर, फिर जमा करें", "It checks every view and shows you where it noticed anything. Then you submit.": "वह हर दृश्य जाँचता है और बताता है कि कहाँ कुछ दिखा। फिर आप जमा करें।",
});
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई",
  "Your inspection": "आपका निरीक्षण", "Let's check your car.": "चलिए, आपकी कार जाँचते हैं।", "One guided recording takes you round the car. I show you where to go and what to shoot.": "एक गाइडेड रिकॉर्डिंग आपको कार के चारों तरफ़ ले जाती है। मैं बताऊँगी कहाँ जाना है और क्या शूट करना है।",
  "See your route": "अपना रास्ता देखें", "A map of where to stand and what to shoot": "कहाँ खड़े होना है और क्या शूट करना है, इसका नक्शा", "Walk round and record": "चारों तरफ़ चलें और रिकॉर्ड करें",
});
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई",
  "Start scanning": "स्कैनिंग शुरू करें",
});
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई",
  "Start in front of the car": "कार के सामने से शुरू करें",
});
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई",
  "Account type": "खाते का प्रकार", "Customer": "ग्राहक", "Reviewer": "रिव्यूअर",
});
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई",
  "Tap a number to see what to cover.": "क्या-क्या कवर करना है, देखने के लिए नंबर दबाएँ।",
});
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई",
  "Found your car.": "आपकी कार मिल गई।",
  "Check the details below, then start your inspection.": "नीचे दी गई जानकारी देखें, फिर निरीक्षण शुरू करें।",
  "Your vehicle": "आपकी कार",
  "What you'll record": "किन हिस्सों को रिकॉर्ड करेंगे",
  "guided views. Tap to see the list.": "दृश्य। सूची देखने के लिए टैप करें।",
  "views, guided one at a time.": "दृश्य, हर चरण पर मार्गदर्शन।",
  "Close scan list": "दृश्यों की सूची बंद करें",
  "Got it": "समझ गए"
});

Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई", "Inspection route": "निरीक्षण का रास्ता", "Start at the front": "सामने से शुरू करें", "Front": "आगे", "Rear": "पीछे" });
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई",
 "At your own pace":"अपनी सुविधा से",
 "Record each view at your own pace. Start wide, move closer for details, then stop and upload.":"हर दृश्य अपनी सुविधा से रिकॉर्ड करें। पहले पूरा हिस्सा दिखाएँ, फिर पास से विवरण दिखाएँ और रोककर अपलोड करें।",
 "Start a few steps back. Show the entire view, then tap Close-up while recording.":"कुछ कदम पीछे से शुरू करें। पूरा हिस्सा दिखाएँ, फिर रिकॉर्डिंग के दौरान पास से रिकॉर्ड करें पर टैप करें।",
 "Move closer on this same side. Scan the surface slowly so scratches and dents are visible. Keep enough context to identify the panel.":"इसी तरफ़ पास आएँ। सतह धीरे-धीरे दिखाएँ ताकि खरोंच और डेंट दिखें। हिस्सा पहचानने के लिए थोड़ा आसपास भी दिखाएँ।",
 "Keep every chassis digit sharp and readable. Stop when you have captured it clearly.":"चेसिस का हर अंक साफ़ दिखाएँ। साफ़ रिकॉर्ड हो जाए तो रोकें।",
 "Show the complete reading clearly. Keep the car parked.":"पूरी रीडिंग साफ़ दिखाएँ। गाड़ी खड़ी रखें।",
 "Show the whole engine bay, then any visible damage. Open the bonnet only when safe.":"पूरा इंजन क्षेत्र और दिखने वाला नुकसान रिकॉर्ड करें। सुरक्षित हो तभी बोनट खोलें।",
 "Wide view captured → Close-up":"पूरा दृश्य रिकॉर्ड हुआ → अब पास से",
 "Close-up in progress":"पास से रिकॉर्ड कर रहे हैं",
 "Stop recording":"रिकॉर्डिंग रोकें",
 "Recording. Stop when finished.":"रिकॉर्डिंग जारी है। पूरा हो जाए तो रोकें।",
 "Ready. Tap Start recording.":"तैयार है। रिकॉर्डिंग शुरू करें पर टैप करें।",
 "Review your recording":"अपनी रिकॉर्डिंग देखें",
 "Check that the whole view and surface details are clear before uploading.":"अपलोड करने से पहले देखें कि पूरा हिस्सा और सतह के विवरण साफ़ दिख रहे हैं।",
 "Upload & next":"अपलोड करें और आगे बढ़ें",
 "Read number again":"नंबर फिर पढ़ें",
 "Uploaded. AI analysis continues in the background.":"अपलोड हो गया। एआई जाँच जारी है।",
 "This looks like the same side you already recorded. Walk to the opposite side and show the whole panel.":"यह पहले रिकॉर्ड की गई तरफ़ जैसी लग रही है। दूसरी तरफ़ जाएँ और पूरा हिस्सा दिखाएँ।",
 "Stay on the same side for the close-up. Move back to the side you started recording.":"पास की रिकॉर्डिंग उसी तरफ़ करें। जहाँ शुरू किया था उस तरफ़ वापस जाएँ।",
 "You moved to a different side. Retake the wide view and close-up on the same side.":"आप दूसरी तरफ़ चले गए। पूरा दृश्य और पास की रिकॉर्डिंग एक ही तरफ़ दोबारा करें।",
 "Direction sensor unavailable. Side confirmation needs review.":"दिशा का सेंसर उपलब्ध नहीं है। सही तरफ़ की पुष्टि समीक्षक करेगा।",
 "Side confirmation needs review. Sensor hints do not prove vehicle position.":"सही तरफ़ की पुष्टि के लिए समीक्षा ज़रूरी है। सेंसर के संकेत अकेले गाड़ी की स्थिति साबित नहीं करते।",
 "Capture the whole view first, then tap Close-up and record the surface details before stopping.":"पहले पूरा हिस्सा दिखाएँ, फिर पास से रिकॉर्ड करें पर टैप करें। सतह दिखाने के बाद रिकॉर्डिंग रोकें।",
 "First record the whole view from a few steps back. Then move closer on the same side for scratches, dents and surface details. You control Start and Stop.":"पहले कुछ कदम पीछे से पूरा हिस्सा रिकॉर्ड करें। फिर उसी तरफ़ पास आकर खरोंच, डेंट और सतह दिखाएँ। रिकॉर्डिंग आप शुरू और बंद करेंगे।",
 "Upload failed. Your recording is still here. Retry upload.":"अपलोड नहीं हुआ। आपकी रिकॉर्डिंग यहीं है। दोबारा अपलोड करें।",
 "This video is too large. Retake this view in a shorter recording.":"यह वीडियो बहुत बड़ा है। इस हिस्से की छोटी रिकॉर्डिंग दोबारा करें।",
 "No video was saved. Please record this view again.":"वीडियो सेव नहीं हुआ। यह हिस्सा दोबारा रिकॉर्ड करें।"
});

Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई", "Show the whole panel from a few steps back. Then tap Close-up.": "कुछ कदम पीछे से पूरा हिस्सा दिखाएँ। फिर पास से रिकॉर्ड करें पर टैप करें।", "Move closer on the same side. Sweep slowly across scratches, dents and the panel surface.": "उसी तरफ़ पास आएँ। खरोंच, डेंट और सतह धीरे-धीरे दिखाएँ।", "Checks passed. Tap Start recording when ready.": "जाँच पूरी हुई। तैयार हों तो रिकॉर्डिंग शुरू करें पर टैप करें।" });

Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई",
 "Finish close-up": "पास की रिकॉर्डिंग पूरी करें",
 "Confirm wide view & stop": "पूरा दृश्य पुष्टि करें और रोकें",
 "Step back to show the whole view again, then confirm and stop.": "पीछे जाकर पूरा हिस्सा फिर दिखाएँ। फिर पुष्टि करके रिकॉर्डिंग रोकें।",
 "Show the whole car view again before confirming.": "पुष्टि से पहले गाड़ी का पूरा हिस्सा फिर दिखाएँ।",
 "You are on a different side. Return to the side where you started this recording.": "आप दूसरी तरफ़ हैं। जहाँ रिकॉर्डिंग शुरू की थी उस तरफ़ वापस जाएँ।"
});
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई", "Example angle": "उदाहरण कोण", "Example angle · Match the view using your own car.": "उदाहरण कोण · अपनी गाड़ी को इसी तरह दिखाएँ।", "Include the roof, windscreen and rear glass. Stay on the ground; never climb on the car.": "छत, सामने और पीछे का शीशा दिखाएँ। ज़मीन पर रहें; गाड़ी पर न चढ़ें।" });
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई", "Example image unavailable. Follow the instructions below.": "उदाहरण तस्वीर उपलब्ध नहीं है। नीचे दिए निर्देशों का पालन करें।" });
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई", "Continuous evidence recording": "लगातार निरीक्षण रिकॉर्डिंग", "Evidence recording is still on. Keep the camera on the same car while you review and upload.": "निरीक्षण रिकॉर्डिंग जारी है। समीक्षा और अपलोड करते समय कैमरा उसी गाड़ी पर रखें।" });

Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई", "The inspection recording stays on while you read this guide. Keep the camera on the same car.": "निर्देश पढ़ते समय भी निरीक्षण रिकॉर्डिंग जारी है। कैमरा उसी गाड़ी पर रखें।" });
Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई", "Engine": "इंजन", "bay": "क्षेत्र", "Chassis": "चेसिस", "number": "नंबर", "reading": "रीडिंग", "Roof": "छत", "& glass": "और शीशा" });

Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई", "Built on trust": "भरोसे की बुनियाद पर" });

Object.assign(hindi, {
  "Model score": "मॉडल स्कोर",
  "Recordings processed. You can submit for final evidence review now.": "रिकॉर्डिंग प्रोसेस हुई। अब अंतिम प्रमाण समीक्षा के लिए जमा कर सकते हैं।",
  "recordings processed": "रिकॉर्डिंग प्रोसेस हुई", "Trust, made visible.": "हर नज़र में भरोसा।" });

// Focus Assist captions and the spoken guide share the same translations.
Object.assign(hindi, {
  "Find your angle": "सही कोण चुनें", "Move closer to the panel": "पैनल के पास आएँ", "Return to the whole view": "पूरा दृश्य फिर दिखाएँ",
  "Return to": "वापस दिखाएँ", "Hold steady — capturing": "स्थिर रखें — तस्वीर ले रहे हैं", "Checking the saved photo": "तस्वीर की जाँच हो रही है",
  "Capturing your photo": "तस्वीर ले रहे हैं", "Overview photo saved": "पूरे दृश्य की तस्वीर सुरक्षित है", "Detail photo saved": "पास की तस्वीर सुरक्षित है",
  "Wide view confirmed": "पूरा दृश्य फिर रिकॉर्ड हुआ", "View": "दृश्य", "Light": "रोशनी", "Sharp": "स्पष्ट", "Voice": "आवाज़", "guidance": "गाइड",
  "Voice guidance": "आवाज़ से मार्गदर्शन", "Target:": "लक्ष्य:", "Current view": "मौजूदा दृश्य", "Live quality checks": "तस्वीर की जाँच",
  "View confirmed by you · final review pending": "आपने दृश्य की पुष्टि की · अंतिम समीक्षा बाकी है",
  "Angle and panel need your confirmation": "कोण और पैनल की पुष्टि आपको करनी है", "Model-verified view": "मॉडल द्वारा सत्यापित दृश्य",
  "I am showing the requested view or panel": "मैं माँगा गया दृश्य या पैनल दिखा रहा हूँ", "See example guide": "उदाहरण देखें", "Hide example": "उदाहरण छिपाएँ",
  "Illustrative guide only · never submitted as evidence": "केवल उदाहरण · निरीक्षण के प्रमाण में नहीं भेजा जाता",
  "Overview example only. Move closer to the named panel.": "यह पूरे दृश्य का उदाहरण है। बताए गए पैनल के पास आएँ।",
  "Example of the requested view": "माँगे गए दृश्य का उदाहरण", "Live camera preview": "कैमरे का सीधा दृश्य", "Exit capture": "कैमरा बंद करें",
  "Simulated camera · not inspection evidence": "टेस्ट कैमरा · निरीक्षण का प्रमाण नहीं", "Photo saved. Check it before continuing.": "तस्वीर सुरक्षित है। आगे बढ़ने से पहले जाँचें।",
  "Quality checked · damage assessment pending": "तस्वीर की गुणवत्ता जाँची · नुकसान की समीक्षा बाकी है", "Overviews": "पूरे दृश्य", "Details": "पास के दृश्य",
  "Take photo": "तस्वीर लें", "Take photo manually": "बटन से तस्वीर लें", "Retake": "फिर लें", "Retry upload": "अपलोड फिर करें", "Captured photos": "ली गई तस्वीरें",
  "All requested views captured": "सभी माँगे गए दृश्य रिकॉर्ड हुए", "Number readability is unverified. A reviewer must check it.": "नंबर की पठनीयता सत्यापित नहीं है। समीक्षक जाँच करेंगे।",
  "Move into better light": "बेहतर रोशनी में आएँ", "Reduce bright reflections": "तेज़ प्रतिबिंब कम करें", "Change angle to reduce the reflection": "प्रतिबिंब कम करने के लिए कोण बदलें",
  "Bring the surface into focus": "सतह को स्पष्ट फ़ोकस में लाएँ", "Hold the phone steady": "फ़ोन स्थिर रखें", "Confirm the requested view": "माँगे गए दृश्य की पुष्टि करें",
  "Point the camera at the car": "कैमरा गाड़ी की ओर करें", "Show the real car, not a screen": "असली गाड़ी दिखाएँ, स्क्रीन नहीं", "Move closer to the car": "गाड़ी के पास आएँ",
  "Step back to fit the whole view": "पूरा दृश्य दिखाने के लिए पीछे जाएँ", "Waiting for a camera frame": "कैमरे की तस्वीर का इंतज़ार है",
  "This inspection needs daylight. Return in daylight.": "इस निरीक्षण के लिए दिन की रोशनी चाहिए। दिन में फिर आएँ।",
  "Camera checks unavailable. Try again or use manual capture.": "कैमरे की जाँच उपलब्ध नहीं है। फिर कोशिश करें या तस्वीर लेने का बटन इस्तेमाल करें।",
  "Camera frame is not ready": "कैमरे की तस्वीर तैयार नहीं है", "Tap the camera preview to start it.": "कैमरा शुरू करने के लिए दृश्य पर टैप करें।",
  "Confirm the requested view before capturing.": "तस्वीर लेने से पहले माँगे गए दृश्य की पुष्टि करें।",
  "The saved photo is unclear. Adjust the view and try again.": "तस्वीर स्पष्ट नहीं है। दृश्य ठीक करके फिर कोशिश करें।",
  "Return to the side where this recording started.": "जहाँ रिकॉर्डिंग शुरू की थी उसी तरफ़ लौटें।",
  "This looks like the same side you already recorded. Show the requested side.": "यह पहले रिकॉर्ड की गई तरफ़ जैसी लगती है। माँगी गई तरफ़ दिखाएँ।",
  "Camera stopped. Restart the inspection to continue.": "कैमरा रुक गया। आगे बढ़ने के लिए निरीक्षण फिर शुरू करें।",
  "Recording interrupted. Restart the inspection before continuing.": "रिकॉर्डिंग बाधित हुई। आगे बढ़ने से पहले निरीक्षण फिर शुरू करें।",
  "Video recording is unavailable in this browser. Use Safari or Chrome.": "इस ब्राउज़र में वीडियो रिकॉर्डिंग उपलब्ध नहीं है। Safari या Chrome इस्तेमाल करें।",
  "Camera needs attention": "कैमरे की जाँच करें", "Exit and restart inspection": "बाहर जाकर निरीक्षण फिर शुरू करें", "Saving photo": "तस्वीर सुरक्षित कर रहे हैं",
  "Hold steady progress": "स्थिर रखने की प्रगति", "No views are requested": "कोई दृश्य नहीं माँगा गया", "The overview is missing. Record this view again.": "पूरा दृश्य बाकी है। इसे फिर रिकॉर्ड करें।",
  "Front bumper detail": "सामने के बंपर का पास का दृश्य", "Rear bumper detail": "पीछे के बंपर का पास का दृश्य", "Roof and glass detail": "छत और शीशे का पास का दृश्य",
  "Left front door detail": "बाएँ सामने के दरवाज़े का पास का दृश्य", "Left rear door detail": "बाएँ पीछे के दरवाज़े का पास का दृश्य",
  "Right front door detail": "दाएँ सामने के दरवाज़े का पास का दृश्य", "Right rear door detail": "दाएँ पीछे के दरवाज़े का पास का दृश्य"
});
Object.assign(hindi, { "Wide view saved": "पूरे दृश्य की तस्वीर सुरक्षित है" });
Object.assign(hindi, {
  "Line up": "सही जगह से दिखाएँ", "Keep the full panel visible": "पूरा पैनल दिखाई देना चाहिए",
  "Capture view": "दृश्य रिकॉर्ड करें", "Retake view": "दृश्य फिर लें",
  "Capture a close-up and a full view at each step. Hold steady for automatic photos; the next view opens automatically.": "हर चरण में पास से और पूरा दृश्य लें। अपने आप तस्वीरों के लिए फ़ोन स्थिर रखें; अगला दृश्य अपने आप खुलेगा।",
  "Show each requested view. Hold steady for an automatic photo, then review and continue.": "हर माँगा गया दृश्य दिखाएँ। अपने आप तस्वीर लेने के लिए स्थिर रखें। फिर जाँचें और आगे बढ़ें।",
  "Photos and silent video are recorded. Audio is always off.": "तस्वीरें और बिना आवाज़ का वीडियो रिकॉर्ड होता है। आवाज़ रिकॉर्ड नहीं होती।"
});

Object.assign(hindi, {
  "Step back for a wide photo": "दूर जाएँ और पूरे दृश्य की तस्वीर लें",
  "Stand back to include the whole requested view. Capture this wide photo before moving closer.": "थोड़ा दूर खड़े होकर माँगा गया पूरा दृश्य दिखाएँ। पास जाने से पहले यह दूर की तस्वीर लें।",
  "Move closer to the named panel. Keep its edges visible and hold steady for a close-up.": "बताए गए पैनल के पास जाएँ। उसके किनारे दिखाते हुए कैमरा स्थिर रखें और पास की तस्वीर लें।",
  "Step back to your starting position. Keep the same angle and the whole view visible.": "शुरुआती जगह पर वापस दूर जाएँ। वही कोण रखें और पूरा दृश्य दिखाएँ।",
  "Capture sequence": "तस्वीर लेने का क्रम", "Close-up": "पास की तस्वीर", "Step back": "वापस दूर जाएँ", "Wide photo": "दूर की तस्वीर"
});

Object.assign(hindi, {
  "Now step back until the whole requested view fits inside the guide. Keep the same angle.": "अब पीछे जाएँ ताकि माँगा गया पूरा दृश्य गाइड में आ जाए। वही कोण रखें।",
  "Close-up saved": "पास की तस्वीर सुरक्षित है", "Full-view photo saved": "पूरे दृश्य की तस्वीर सुरक्षित है",
  "Full view": "पूरा दृश्य", "Angle complete. Preparing the next view.": "यह कोण पूरा हुआ। अगले दृश्य की तैयारी हो रही है।",
  "Now step back for the full view.": "अब पूरे दृश्य के लिए पीछे जाएँ।",
  "Capture paused": "तस्वीर लेना रुका है", "Saved on this device": "इस डिवाइस पर सुरक्षित है",
  "Hold steady": "कैमरा स्थिर रखें", "Overview example only": "केवल पूरे दृश्य का उदाहरण", "Example only": "केवल उदाहरण",
  "Close-up + full view complete": "पास की और पूरे दृश्य की तस्वीरें पूरी हुईं",
  "Photo retained. Preparing the next capture.": "तस्वीर सुरक्षित है। अगली तस्वीर की तैयारी हो रही है।",
  "Uploading this view…": "इस दृश्य को अपलोड कर रहे हैं…",
  "Upload failed. Photos are retained on this device.": "अपलोड नहीं हुआ। तस्वीरें इस डिवाइस पर सुरक्षित हैं।",
  "Saved on this device · upload pending": "इस डिवाइस पर सुरक्षित · अपलोड बाकी है",
  "Continuing automatically · pause to review": "अपने आप आगे बढ़ेंगे · जाँचने के लिए रोकें",
  "Step back for the full view": "पूरे दृश्य के लिए पीछे जाएँ", "Light good": "रोशनी ठीक है", "Image sharp": "तस्वीर स्पष्ट है", "Steady": "स्थिर",
  "Show example in camera": "कैमरे में उदाहरण दिखाएँ", "Example": "उदाहरण", "Pause": "रोकें", "Resume": "फिर शुरू करें",
  "Angle progress": "कोणों की प्रगति", "Angles captured": "कोणों की तस्वीरें", "Uploaded": "अपलोड हुए",
  "This photo duplicates an earlier capture. Move to the requested framing and try again.": "यह पिछली तस्वीर की नकल है। माँगा गया दृश्य दिखाकर फिर कोशिश करें।",
  "Move closer, keeping the named panel and its edges visible": "बताया गया पैनल और उसके किनारे दिखाते हुए पास आएँ",
  "Confirm the named panel and keep its edges visible": "बताए गए पैनल की पुष्टि करें और उसके किनारे दिखाएँ",
  "Car framing unavailable · confirm the requested view": "कार के फ्रेम की जाँच उपलब्ध नहीं · माँगे गए दृश्य की पुष्टि करें"
});

Object.assign(hindi, {
  "Wrong way · turn back to the route": "उल्टी दिशा · रूट पर लौटें", "Stuck? Continue from here": "अटक गए? यहीं से आगे बढ़ें",
  "Reverse turn detected · capture paused. Follow the same route.": "उल्टी दिशा मिली · कैप्चर रुका है। उसी रूट पर चलें।",
  "Wrong angle · return to the requested view to capture.": "गलत कोण · कैप्चर के लिए बताए गए व्यू पर लौटें।",
  "Return to the front · continue around the car in the same direction.": "आगे के हिस्से पर लौटें · उसी दिशा में गाड़ी के चारों ओर चलें।",
  "Some views could not be uploaded. Check your connection and retry.": "कुछ व्यू अपलोड नहीं हो सके। कनेक्शन जाँचें और दोबारा कोशिश करें।",
  "The photo took too long. Please try again.": "फ़ोटो में बहुत देर लगी। कृपया फिर कोशिश करें।",
  "Each view needs a wide photo first, then a close-up. Confirm the framing and hold steady for automatic capture.": "हर व्यू के लिए पहले पूरी गाड़ी की फ़ोटो, फिर क्लोज़-अप लें। फ्रेमिंग पक्की करें और ऑटो-कैप्चर के लिए स्थिर रहें।",
  "Turn your phone sideways to start": "शुरू करने के लिए फ़ोन को आड़ा करें", "Continue upright": "सीधे फ़ोन में ही जारी रखें",
  "The camera works in landscape. It opens as soon as you turn the phone.": "कैमरा आड़े (लैंडस्केप) मोड में चलता है। फ़ोन घुमाते ही यह खुल जाएगा।",
  "How It Works": "यह कैसे काम करता है",
  "Sign in": "साइन इन",
  "Photo of your RC": "आपकी RC की फ़ोटो",
  "Guided walk-around (about 5 min)": "गाइड के साथ गाड़ी के चारों ओर चक्कर (लगभग 5 मिनट)",
  "Result": "नतीजा",
  "Enter your mobile number": "अपना मोबाइल नंबर डालें",
  "We will send you a code to sign in.": "साइन इन के लिए हम आपको एक कोड भेजेंगे।",
  "Required": "ज़रूरी",
  "Recommended": "बेहतर रहेगा",
  "Registration date": "रजिस्ट्रेशन की तारीख",
  "Some views could not be checked. Retake them to submit.": "कुछ व्यू जाँचे नहीं जा सके। सबमिट करने के लिए उन्हें दोबारा लें।",
  "Retake the views above to submit": "सबमिट करने के लिए ऊपर के व्यू दोबारा लें",
  "Retry analysis": "फिर से विश्लेषण करें",
  "Submit": "सबमिट करें",
  "AI scan result": "AI स्कैन का नतीजा",
  "1 possible issue": "1 संभावित समस्या",
  "possible issues": "संभावित समस्याएँ",
  "Marks show roughly where on the car each possible issue was seen. A reviewer confirms every one.": "निशान लगभग वहाँ दिखाते हैं जहाँ कार पर हर संभावित समस्या दिखी। हर एक की पुष्टि रिव्यूअर करता है।",
  "The AI did not flag any damage. A reviewer still checks your photos.": "AI ने कोई नुकसान चिह्नित नहीं किया। फिर भी रिव्यूअर आपकी फ़ोटो जाँचता है।",
  "See the photo findings": "फ़ोटो के नतीजे देखें",
  "Send to reviewer": "रिव्यूअर को भेजें",
  "Sent to reviewer": "रिव्यूअर को भेज दिया गया",
  "A reviewer will take about 1 hour to review your inspection.": "रिव्यूअर को आपके इंस्पेक्शन की समीक्षा में लगभग 1 घंटा लगेगा।",
  "Taking you to the homepage…": "आपको होमपेज पर ले जा रहे हैं…",
  "Go to homepage": "होमपेज पर जाएँ",
  "Inspect your car": "अपनी कार की जाँच करें",
  "without the hassle.": "बिना झंझट के।",
  "Walk around": "कार के चारों ओर घूमें",
  "AI flags damage": "AI नुकसान चिह्नित करता है",
  "Reviewer confirms": "रिव्यूअर पुष्टि करता है",
  "Login": "लॉगिन",
  "Signing in…": "साइन इन हो रहा है…",
  "A car drawn in flowing blue characters": "बहते नीले अक्षरों से बनी कार",
  "Under the hood": "बोनट के नीचे",
  "Get to know the four minds behind the code. Say hello on LinkedIn.": "कोड के पीछे के चार दिमाग़ों को जानिए। LinkedIn पर नमस्ते कहें।",
  "Scan submitted": "स्कैन सबमिट हो गया",
  "Run the AI scan to see how scratches and dents will be shown on your car.": "AI स्कैन चलाकर देखें कि आपकी कार पर खरोंच और डेंट कैसे दिखेंगे।",
  "Start AI scan": "AI स्कैन शुरू करें",
  "Skip to photos": "फ़ोटो पर जाएँ",
  "AI scan running": "AI स्कैन चल रहा है",
  "Reading the 3D scan": "3D स्कैन पढ़ा जा रहा है",
  "Checking every panel": "हर पैनल जाँचा जा रहा है",
  "Looking for scratches and dents": "खरोंच और डेंट ढूँढे जा रहे हैं",
  "Marking what it found": "जो मिला उसे चिह्नित किया जा रहा है",
  "AI scan preview": "AI स्कैन प्रीव्यू",
  "Simulated": "सिमुलेशन",
  "Simulated marks, to show how findings will look. Real damage is checked from your photos.": "ये सिमुलेटेड निशान हैं, जो दिखाते हैं कि नतीजे कैसे दिखेंगे। असली नुकसान आपकी फ़ोटो से जाँचा जाता है।",
  "Drag to turn · pinch to zoom · tap a mark to jump": "घुमाने के लिए ड्रैग करें · ज़ूम के लिए पिंच करें · जाने के लिए निशान पर टैप करें",
  "Show the whole car": "पूरी कार दिखाएँ",
  "Continue to photos": "फ़ोटो लेने के लिए आगे बढ़ें",
  "Scratch": "खरोंच", "Dent": "डेंट", "Minor": "हल्का", "Moderate": "मध्यम",
  "Right front door": "दायाँ आगे का दरवाज़ा", "Rear bumper": "पीछे का बम्पर", "Bonnet": "बोनट", "Left rear door": "बायाँ पीछे का दरवाज़ा",
  "3D scan of your car": "आपकी कार का 3D स्कैन",
  "Skip": "छोड़ें",
  "The 3D preview could not load": "3D प्रीव्यू लोड नहीं हो सका",
  "You can continue with your photos.": "आप फ़ोटो लेकर आगे बढ़ सकते हैं।",
  "Preparing the 3D scan": "3D स्कैन तैयार हो रहा है",
  "Loading…": "लोड हो रहा है…",
  "Scroll to scan around the car": "कार के चारों ओर स्कैन करने के लिए स्क्रॉल करें",
  "Scan complete": "स्कैन पूरा हुआ",
  "All check points are mapped. Next: take a photo of each view.": "सभी चेक पॉइंट देख लिए गए। अब हर व्यू की फ़ोटो लें।",
  "Submit scan": "स्कैन सबमिट करें",
  "Last year's policy": "पिछले साल की पॉलिसी",
  "Keep it handy, if you had one.": "अगर थी, तो पास रखें।",
  "Know where to find it on the car.": "गाड़ी पर इसे कहाँ देखना है, यह पता हो।",
  "Open sunlight": "खुली धूप",
  "Not under a tree, or inside a garage, workshop, basement or parking lot.": "पेड़ के नीचे या गैराज, वर्कशॉप, बेसमेंट या पार्किंग में नहीं।",
  "Clean glass": "साफ़ शीशे",
  "The windshield and windows are clean.": "विंडशील्ड और खिड़कियाँ साफ़ हैं।",
  "Your car, your privacy": "आपकी कार, आपकी प्राइवेसी",
  "This is my car, or I have the owner's OK. AI helps check the photos. It stays private and is used only for this inspection.": "यह मेरी कार है, या मालिक की अनुमति है। AI फ़ोटो जाँचने में मदद करता है। यह निजी रहता है और सिर्फ़ इसी निरीक्षण के लिए इस्तेमाल होता है।",
  "Please make sure each of these is true.": "कृपया पक्का करें कि ये सभी बातें सही हैं।",
  "I agree to all of the above and to the Terms and Conditions.": "मैं ऊपर की सभी बातों और नियम एवं शर्तों से सहमत हूँ।",
  "Main side of the RC": "RC का मुख्य हिस्सा",
  "Only one photo is needed: the main side with your details": "सिर्फ़ एक फ़ोटो चाहिए: RC का वह हिस्सा जिस पर आपकी जानकारी है",
  "Choose from gallery": "गैलरी से चुनें",
  "Reading your RC": "आपकी RC पढ़ी जा रही है",
  "This takes a few seconds. You can check and fix everything next.": "इसमें कुछ सेकंड लगते हैं। आगे आप सब कुछ देखकर ठीक कर सकते हैं।",
  "Registration number": "रजिस्ट्रेशन नंबर",
  "Make and model": "कंपनी और मॉडल",
  "Please check": "कृपया जाँचें",
  "Reading…": "पढ़ रहे हैं…",
  "Registration Certificate. We read the details so you don't have to type them.": "रजिस्ट्रेशन सर्टिफ़िकेट। हम जानकारी पढ़ लेते हैं, आपको टाइप नहीं करनी पड़ेगी।",
  "Hold it flat and fill the frame": "उसे सीधा पकड़ें और फ्रेम भरें",
  "No glare or shadow on the card": "कार्ड पर चमक या परछाईं न हो",
  "A plastic smart card, a paper RC, or a screenshot of your RC from mParivahan or DigiLocker works": "प्लास्टिक स्मार्ट कार्ड, काग़ज़ की RC, या mParivahan / DigiLocker से RC का स्क्रीनशॉट चलेगा",
  "Read my RC": "मेरी RC पढ़ें",
  "Skip RC (demo)": "RC छोड़ें (डेमो)",
  "Sign out and go back?": "साइन आउट करके वापस जाएँ?",
  "Is this your car?": "क्या यह आपकी गाड़ी है?",
  "Check what we read from your RC. Fix anything that is not right.": "RC से जो हमने पढ़ा उसे देखें। जो ग़लत हो उसे ठीक करें।",
  "Make": "कंपनी",
  "Model": "मॉडल",
  "Chassis number (last 6)": "चेसिस नंबर (आख़िरी 6)",
  "Your RC hides most of the chassis number. We only need the last 6.": "आपकी RC में चेसिस नंबर ज़्यादातर छिपा है। हमें सिर्फ़ आख़िरी 6 चाहिए।",
  "Fuel": "ईंधन",
  "Colour": "रंग",
  "Year of registration": "रजिस्ट्रेशन का साल",
  "Choose": "चुनें",
  "Saving…": "सेव हो रहा है…",
  "Yes, this is my car": "हाँ, यह मेरी गाड़ी है",
  "Retake RC photo": "RC की फ़ोटो दोबारा लें",
  "Not read": "पढ़ा नहीं गया",
  "Check the registration number": "रजिस्ट्रेशन नंबर जाँचें",
  "Enter the last 6 characters": "आख़िरी 6 अक्षर/अंक डालें",
  "Enter a valid year": "सही साल डालें",
  "Petrol": "पेट्रोल",
  "Diesel": "डीज़ल",
  "CNG": "सीएनजी",
  "Electric": "इलेक्ट्रिक",
  "Hybrid": "हाइब्रिड",
  "I have last year's policy, if I had one.": "मेरे पास पिछले साल की पॉलिसी है, अगर थी तो।",
  "New number. We will start a fresh inspection for it.": "नया नंबर। हम इसके लिए नई इंस्पेक्शन शुरू करेंगे।",
  "Car check unavailable · keep the whole car in view, then tap": "कार चेक उपलब्ध नहीं · पूरी गाड़ी फ्रेम में रखें, फिर दबाएँ",
  "Your phone is sideways but the screen did not turn. Turn off rotation lock (iPhone: Control Centre, Android: quick settings), then try again.": "आपका फ़ोन आड़ा है पर स्क्रीन नहीं घूमी। रोटेशन लॉक बंद करें (iPhone: कंट्रोल सेंटर, Android: क्विक सेटिंग), फिर दोबारा कोशिश करें।",
  "Needs more light": "और रोशनी चाहिए",
  "Not sharp yet · hold still": "अभी साफ़ नहीं · स्थिर रखें",
  "Glare · tilt the phone": "चमक · फ़ोन झुकाएँ",
  "Walk to the next view": "अब अगले व्यू पर जाएँ", "Now move closer for the close-up": "अब क्लोज़-अप के लिए पास जाएँ",
  "Move closer to the named panel and keep its edges visible": "बताए गए पैनल के पास जाएँ और उसके किनारे दिखते रखें",
  "Stand back so the whole view fits in the frame": "पीछे हटें ताकि पूरा दृश्य फ्रेम में आ जाए",
  "Move to the next named panel.": "अब अगले बताए गए पैनल को दिखाएँ।",
  "Captured locally · keep this page open until upload": "तस्वीर यहाँ सुरक्षित है · अपलोड होने तक यह पेज खुला रखें"
});

Object.assign(hindi, {
  "Move to": "यहाँ जाएँ:", "We will capture a close-up, then a full view.": "पहले पास की, फिर पूरे दृश्य की तस्वीर लेंगे।",
  "Review or retake saved photos": "सुरक्षित तस्वीरें देखें या फिर से लें"
});

Object.assign(hindi, { "Move to the next view": "अगले दृश्य की जगह पर जाएँ" });

Object.assign(hindi, {
  "Car check simulated": "कार की जाँच का डेमो", "Document close-up": "दस्तावेज़ की तस्वीर",
  "Car detected": "कार दिखाई दे रही है", "Car not seen": "कार नहीं दिख रही", "Car check unavailable": "कार की जाँच उपलब्ध नहीं",
  "Checking for car…": "कार की जाँच हो रही है…", "Car check unavailable. Retry the car check.": "कार की जाँच उपलब्ध नहीं। फिर कोशिश करें।",
  "Include more of the car": "कार का अधिक हिस्सा दिखाएँ", "Confirm angle · car check cannot identify panels": "कोण की पुष्टि करें · कार की जाँच पैनल नहीं पहचानती",
  "Confirm this view": "इस दृश्य की पुष्टि करें", "Move closer · keep the panel visible": "पास आएँ · पैनल पूरा दिखाएँ",
  "Step back · fit the whole view": "पीछे जाएँ · पूरा दृश्य दिखाएँ"
});

Object.assign(hindi, {
  "Both photos saved": "दोनों तस्वीरें सुरक्षित हैं", "Photos saved": "तस्वीरें सुरक्षित हैं", "Photo saved": "तस्वीर सुरक्षित है",
  "Complete": "पूरा हुआ", "Capture complete": "तस्वीरें लेना पूरा हुआ", "All requested photos captured": "माँगी गई सभी तस्वीरें ली गईं",
  "Uploads received. Continue to the inspection summary.": "अपलोड मिल गए हैं। अब निरीक्षण का सारांश देखें।",
  "Next: close-up, then full view": "अगला: पहले पास की, फिर पूरे दृश्य की तस्वीर", "Next required inspection view": "अगला ज़रूरी निरीक्षण दृश्य",
  "View confirmed by you": "आपने दृश्य की पुष्टि की", "Move closer": "पास आएँ", "Step back": "पीछे जाएँ",
  "Keep the whole requested view visible": "माँगा गया पूरा दृश्य दिखाएँ", "Angle": "कोण", "Frame your car": "कार को फ्रेम में रखें",
  "Saved locally": "यहाँ सुरक्षित है", "Saved locally · keep this page open": "यहाँ सुरक्षित है · यह पेज खुला रखें",
  "Return view": "वापसी का दृश्य", "Next": "अगला", "Adjust and retry": "कैमरा ठीक करके फिर कोशिश करें"
});

Object.assign(hindi, { "Show the requested view": "माँगा गया दृश्य दिखाएँ" });

Object.assign(hindi, {
 "Camera options": "कैमरा विकल्प", "Options": "विकल्प", "Retry car check": "कार की जाँच फिर करें",
 "Confirm requested view": "माँगे गए दृश्य की पुष्टि करें", "Keep the front section in frame": "आगे का हिस्सा फ्रेम में रखें",
 "Choose a photo to retake": "फिर से लेने के लिए तस्वीर चुनें", "Finish capture": "तस्वीरें लेना पूरा करें"
});

Object.assign(hindi, { "Front-left": "आगे-बायाँ", "Rear-left": "पीछे-बायाँ", "Rear-right": "पीछे-दायाँ", "Front-right": "आगे-दायाँ" });

Object.assign(hindi, {
  "Take photo":"फ़ोटो लें", "Photo":"फ़ोटो", "Photo saved":"फ़ोटो सेव हुई", "Review photos":"फ़ोटो देखें",
  "Ready · tap to take photo":"तैयार · फ़ोटो लेने के लिए बटन दबाएँ",
  "Fit the requested view, then tap the camera button":"माँगा गया दृश्य फ्रेम में रखें, फिर कैमरा बटन दबाएँ",
  "Point the camera at the car":"कार दिख नहीं रही। कैमरा कार की ओर करें",
  "Bring the surface into focus":"फ़ोटो साफ़ नहीं है। कैमरा फ़ोकस करें",
  "Car check unavailable. Retry the car check.":"कार की जाँच उपलब्ध नहीं है। कार जाँच दोबारा चलाएँ",
  "One photo per view":"हर दृश्य की एक फ़ोटो",
  "Take one clear photo at each view. Tap the camera button when ready; follow the direction guide.":"हर दृश्य की एक साफ़ फ़ोटो लें। तैयार होने पर कैमरा बटन दबाएँ और दिशा का पालन करें।",
  "Tap the camera once at each requested view. Clear photos only; follow the route around your car.":"हर माँगे गए दृश्य पर कैमरा बटन एक बार दबाएँ। साफ़ फ़ोटो लें और कार के चारों ओर बताए रास्ते पर चलें।",
  "Walk round and take photos":"कार के चारों ओर चलकर फ़ोटो लें", "Start guided photos":"निर्देशों के साथ फ़ोटो लें",
  "Photo saved · move to the next requested view":"फ़ोटो सेव हुई · अगले माँगे गए दृश्य पर जाएँ",
  "Keep the engraved chassis number readable":"खुदा हुआ चेसिस नंबर साफ़ दिखाएँ",
  "One photo per view. Continue to analyze your photos.":"हर दृश्य की एक फ़ोटो ली गई। फ़ोटो की जाँच के लिए आगे बढ़ें।",
  "Low light: small damage may be missed.":"कम रोशनी: छोटा नुकसान छूट सकता है।", "Slightly soft focus: small damage may be missed.":"फ़ोटो थोड़ी धुंधली है: छोटा नुकसान छूट सकता है।", "Bright areas or reflections: damage there may be hidden.":"तेज़ चमक या रिफ़्लेक्शन: वहाँ का नुकसान छिपा हो सकता है।", "Photo limitations":"फ़ोटो की सीमाएँ", "Or wait a few seconds to finish without it.":"या कुछ सेकंड रुकें, इसके बिना आगे बढ़ जाएगा।", "The upload took too long. Check your connection and retry.":"अपलोड में बहुत समय लगा। इंटरनेट जाँचकर फिर कोशिश करें।", "Low resolution: small damage may be missed.":"कम रेज़ोल्यूशन: छोटा नुकसान छूट सकता है।",
  "Zoom in":"ज़ूम बढ़ाएँ", "Zoom out":"ज़ूम घटाएँ", "Fit to screen":"पूरी फ़ोटो दिखाएँ", "Show markers":"निशान दिखाएँ", "Hide markers":"निशान छिपाएँ", "Photo controls":"फ़ोटो के बटन", "Photo. Pinch or use the buttons to zoom.":"फ़ोटो। ज़ूम के लिए पिंच करें या बटन दबाएँ।", "This photo could not be loaded.":"यह फ़ोटो खुल नहीं पाई।", "Loading photo…":"फ़ोटो खुल रही है…", "Needs human review":"व्यक्ति की जाँच ज़रूरी", "Approximate area marked by the model, not a verified location.":"मॉडल का अनुमानित क्षेत्र, पक्की जगह नहीं।", "This photo was saved cut down to a small area. Parts of the car may be outside it: retake it if the whole view matters.":"यह फ़ोटो एक छोटे हिस्से तक काटकर सेव हुई थी। कार के कुछ हिस्से बाहर हो सकते हैं: पूरा दृश्य ज़रूरी हो तो दोबारा लें।", "The camera is adjusting. Try again in a moment.":"कैमरा सेट हो रहा है। थोड़ी देर में फिर कोशिश करें।", "The camera changed while saving. Try again.":"सेव करते समय कैमरा बदल गया। फिर कोशिश करें।", "Photo could not be loaded.":"फ़ोटो खुल नहीं पाई।", "Try again":"फिर कोशिश करें",
  "AI analysis complete":"AI जाँच पूरी हुई", "Sending your inspection to our reviewer":"आपका निरीक्षण हमारे रिव्यूअर को भेजा जा रहा है", "This takes a moment. Keep this screen open.":"इसमें थोड़ा समय लगेगा। यह स्क्रीन खुली रखें।", "View the AI findings first":"पहले AI के नतीजे देखें", "Your inspection has been sent for human review. We will update you here.":"आपका निरीक्षण मानव समीक्षा के लिए भेज दिया गया है। यहीं आपको अपडेट मिलेगा।", "Back to home":"होम पर वापस", "View inspection details":"निरीक्षण का विवरण देखें",
  "Analyze with AI":"AI से जाँच करें", "Photos captured":"फ़ोटो ली गईं", "photos captured":"फ़ोटो ली गईं",
  "Analyzing your captured photos. This takes a moment.":"आपकी ली गई फ़ोटो की जाँच हो रही है। थोड़ा समय लगेगा।",
  "Model confidence":"मॉडल का विश्वास स्कोर", "Human review required":"मानवीय समीक्षा ज़रूरी है",
  "findings below 90% model confidence · human review required":"नतीजों का मॉडल स्कोर 90% से कम है · मानवीय समीक्षा ज़रूरी है",
  "Model scores are not accuracy guarantees.":"मॉडल का स्कोर सटीकता की गारंटी नहीं है।"
});

Object.assign(hindi, {
  "Photos can only be taken sideways. Turn off Portrait Orientation Lock on iPhone, then rotate your phone.":"फ़ोटो केवल आड़े फ़ोन से ली जा सकती है। iPhone में पोर्ट्रेट ओरिएंटेशन लॉक बंद करें, फिर फ़ोन घुमाएँ।",
  "Landscape photo required. Turn your phone sideways and try again.":"आड़ी फ़ोटो ज़रूरी है। फ़ोन आड़ा करके दोबारा फ़ोटो लें।",
  "Night demo · use good lighting":"रात का डेमो · अच्छी रोशनी रखें"
});

Object.assign(hindi, { "Skip chassis, engine bay and odometer (model test)":"चेसिस, इंजन और ओडोमीटर छोड़ें (मॉडल टेस्ट)" });

Object.assign(hindi, { "Skip roof, chassis, engine bay and odometer (model test)":"छत, चेसिस, इंजन और ओडोमीटर छोड़ें (मॉडल टेस्ट)" });
