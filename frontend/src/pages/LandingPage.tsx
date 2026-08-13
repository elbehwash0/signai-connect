import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';

const HERO_IMG = 'https://lh3.googleusercontent.com/aida-public/AB6AXuByy6SjlvyOM8_RJXBUzNNl4l_bdB2pn82s7yooqMZLiwaLY5XeONrliAuCnhEkD48mxsmi5dWBfKrZXe1GRzQAG7oc7dHAV2Xq25LBJ24DMj97vVN7ZExKTgOkNSmS2oCd9TgyurgCTsfAiu5_p9YXMwPagvUXf-DA481J213_sVY1zA_UzOKk5fAD_VYWae87TzFPoWGYYNKK4bKkWFLL8_Rhj2smEjntDv2jWthpoGtz7Cos1oSx_7jpG4yPuAjzy1ZRzNO3_pE';
const CAM_IMG = 'https://lh3.googleusercontent.com/aida-public/AB6AXuCmnVFNkPnRG7A88gWyshNlexA3WxTiphUjqrWFnX7U885T1XjmjxlZtfgL9wggvzVs2q1IOFTRrVSWL9yaAXgau7Ov0NVmbkjky_ubMGxglm4SmFIZd-NP392SImZNNbp1dX-cXLvQuM9_lY24UGN0e8xCqKbzqQ0JYsfsPDcyunefay36tONQxJiIJdNlWgXL8xw21EenbjSmf134Cev7pYv-zN6J_1bb2vYEM-MeuuOPVeQnUUl0-IRr4xrjXUhq0ejdZA-gVhk';
const AVA_IMG = 'https://lh3.googleusercontent.com/aida-public/AB6AXuDtNaLs0FAMH9-oGjcK62TScCYPAJ8vp2Y2Z1qixlfUrWGlWAiBfIR5tINxkmeljDdIZp30MRA7zIFEvFsoZLkUcPu6H7ilFvNMzcfs-dMyDTtLP_jD8hEW6SLWIKNVMSP6iL1cGu_euCwMwQulWu8F2qsDsVAW6CKwIHbO93Ky3zHYRuRsZdBfojn1UqmQcrob3COUS-IUrZKPfyUKJylKPMwkNB7kxaXgv0Y0iZZSoe__FIBIDZMr6JOA3daorc0cx7vO_ENXli8';
const TEAM_IMG = 'https://lh3.googleusercontent.com/aida-public/AB6AXuAcX68G8AvZYO6Q8NsqDLiF81l1E6jltHwpUKSV1-9ikZVPY8kiSFviAgBRVCGY71er1uhVNWHPYF7GlIsclBXjG8UNY-uLkJJPtLeySJH5TL2LHnQeKQYY5BTArlf9VWxH5ZQGYR0A7QGwiQNBXumUqx5P5yfN64258p4qK1YV9DZBlp8ubKpY8rW3TgGO8c0LeBtDR4UGRUn419xoqSuT-wrfkhpYeTVVk4QtP-K-uIPgvLDGJQ--j6Mwcev3t4RZ5SrQTWLHiKU';

export default function LandingPage() {
  const nav = useNavigate();
  const goSignup = () => nav('/signup');
  const goLogin = () => nav('/login');

  useEffect(() => {
    const hash = window.location.hash;
    if (hash) {
      const id = hash.replace('#', '');
      const element = document.getElementById(id);
      if (element) {
        setTimeout(() => {
          element.scrollIntoView({ behavior: 'smooth' });
        }, 150);
      }
    }
  }, []);

  const scrollToSection = (id: string) => (e: React.MouseEvent) => {
    e.preventDefault();
    const element = document.getElementById(id);
    if (element) {
      element.scrollIntoView({ behavior: 'smooth' });
    }
  };

  return (
    <div className="bg-background text-on-background font-body-base antialiased min-h-screen flex flex-col">
      {/* TopAppBar */}
      <header className="bg-slate-950/80 backdrop-blur-md docked full-width top-0 sticky border-b border-white/[0.06]/50 shadow-sm z-50">
        <div className="flex justify-between items-center w-full px-6 py-4 max-w-[1280px] mx-auto z-50">
          <div className="flex items-center gap-8">
            <span className="text-2xl font-black text-slate-50 italic tracking-tighter select-none">Arabic SignAI</span>
            <nav className="hidden md:flex gap-6 font-lexend text-sm font-medium tracking-wide">
              <a
                onClick={scrollToSection('features')}
                className="text-[#8888A0] hover:text-blue-400 transition-colors duration-200 cursor-pointer"
                href="#features"
              >
                Features
              </a>
              <a
                onClick={scrollToSection('about')}
                className="text-[#8888A0] hover:text-blue-400 transition-colors duration-200 cursor-pointer"
                href="#about"
              >
                About Us
              </a>
            </nav>
          </div>
          <div className="flex items-center gap-4 font-lexend text-sm font-medium tracking-wide">
            <button
              onClick={goLogin}
              className="text-[#8888A0] hover:text-blue-400 transition-colors duration-200 active:opacity-80 scale-95 transition-all"
            >
              Login
            </button>
            <button
              onClick={goSignup}
              className="bg-primary-container text-on-primary-container px-4 py-2 rounded-lg font-label-bold text-label-bold hover:shadow-lg hover:shadow-primary-container/20 transition-all"
            >
              Sign Up
            </button>
          </div>
        </div>
      </header>

      <main className="flex-grow">
        {/* Hero Section */}
        <section className="w-full max-w-container-max mx-auto px-gutter py-20 md:py-32 flex flex-col md:flex-row items-center gap-12">
          <div className="flex-1 flex flex-col gap-6">
            <h1 className="font-display-hero text-display-hero text-[#F0F0F8]">Mastering the Motion of Language</h1>
            <p className="font-body-lg text-body-lg text-[#F0F0F8]-variant max-w-xl">
              Bridging communication gaps with advanced, real-time AI sign language translation. Empowering individuals and organizations with seamless understanding.
            </p>
            <div className="flex flex-wrap gap-4 mt-4">
              <button
                onClick={goSignup}
                className="bg-primary-container text-on-primary-container px-6 py-3 rounded-lg font-label-bold text-label-bold hover:shadow-[0_0_15px_rgba(43,108,238,0.5)] transition-all"
              >
                Get Started
              </button>
            </div>
          </div>
          <div className="flex-1 w-full relative">
            <div className="aspect-[4/3] rounded-xl overflow-hidden border border-outline-variant relative">
              <div className="absolute inset-0 bg-gradient-to-tr from-primary-container/20 to-transparent z-10"></div>
              <img alt="Sign Language AI in action" className="w-full h-full object-cover" src={HERO_IMG} />
            </div>
          </div>
        </section>

        {/* Features Bento Grid */}
        <section className="w-full max-w-container-max mx-auto px-gutter py-16">
          <div className="text-center mb-12">
            <h2 className="font-headline-section text-headline-section text-[#F0F0F8]">Core Capabilities</h2>
            <p className="font-body-base text-body-base text-[#F0F0F8]-variant mt-2">Engineered for linguistic mastery</p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {/* Feature 1 */}
            <div className="bg-surface-container-low border border-outline-variant rounded-xl overflow-hidden hover:border-primary/50 hover:shadow-lg transition-all group">
              <div className="h-40 bg-gradient-to-br from-surface-variant to-surface-container-highest relative overflow-hidden">
                <div
                  className="absolute inset-0 bg-[url('https://images.unsplash.com/photo-1550751827-4bd374c3f58b?q=80&amp;w=2070&amp;auto=format&amp;fit=crop')] bg-cover bg-center opacity-30 mix-blend-overlay"
                ></div>
                <div className="absolute inset-0 flex items-center justify-center">
                  <span
                    className="material-symbols-outlined text-5xl text-primary"
                    style={{ fontVariationSettings: "'FILL' 1" }}
                  >
                    photo_camera
                  </span>
                </div>
              </div>
              <div className="p-card-padding">
                <h3 className="font-label-bold text-label-bold text-[#F0F0F8] mb-2">Real-time Camera Recognition</h3>
                <p className="font-body-base text-body-base text-[#F0F0F8]-variant">Instantly translate fluid sign language gestures into text or spoken word with sub-second latency.</p>
              </div>
            </div>
            {/* Feature 2 */}
            <div className="bg-surface-container-low border border-outline-variant rounded-xl overflow-hidden hover:border-primary/50 hover:shadow-lg transition-all group">
              <div className="h-40 bg-gradient-to-br from-surface-variant to-surface-container-highest relative overflow-hidden">
                <div
                  className="absolute inset-0 bg-[url('https://images.unsplash.com/photo-1620641788421-7a1c342ea42e?q=80&amp;w=1974&amp;auto=format&amp;fit=crop')] bg-cover bg-center opacity-30 mix-blend-overlay"
                ></div>
                <div className="absolute inset-0 flex items-center justify-center">
                  <span
                    className="material-symbols-outlined text-5xl text-secondary"
                    style={{ fontVariationSettings: "'FILL' 1" }}
                  >
                    record_voice_over
                  </span>
                </div>
              </div>
              <div className="p-card-padding">
                <h3 className="font-label-bold text-label-bold text-[#F0F0F8] mb-2">Text-to-Sign Avatar</h3>
                <p className="font-body-base text-body-base text-[#F0F0F8]-variant">Convert spoken word or text into natural, emotionally expressive sign language via our proprietary 3D avatar.</p>
              </div>
            </div>
            {/* Feature 3 */}
            <div className="bg-surface-container-low border border-outline-variant rounded-xl overflow-hidden hover:border-primary/50 hover:shadow-lg transition-all group">
              <div className="h-40 bg-gradient-to-br from-surface-variant to-surface-container-highest relative overflow-hidden">
                <div
                  className="absolute inset-0 bg-[url('https://images.unsplash.com/photo-1522071820081-009f0129c71c?q=80&amp;w=2070&amp;auto=format&amp;fit=crop')] bg-cover bg-center opacity-30 mix-blend-overlay"
                ></div>
                <div className="absolute inset-0 flex items-center justify-center">
                  <span
                    className="material-symbols-outlined text-5xl text-tertiary-container"
                    style={{ fontVariationSettings: "'FILL' 1" }}
                  >
                    groups
                  </span>
                </div>
              </div>
              <div className="p-card-padding">
                <h3 className="font-label-bold text-label-bold text-[#F0F0F8] mb-2">Community Learning</h3>
                <p className="font-body-base text-body-base text-[#F0F0F8]-variant">Engage with a global community to practice, refine skills, and contribute to our evolving gesture database.</p>
              </div>
            </div>
          </div>
        </section>

        {/* How It Works Section */}
        <section className="w-full bg-surface-container-low border-y border-outline-variant py-20">
          <div className="max-w-container-max mx-auto px-gutter">
            <div className="text-center mb-16">
              <h2 className="font-headline-section text-headline-section text-[#F0F0F8]">Seamless Translation Workflow</h2>
            </div>
            <div className="flex flex-col md:flex-row justify-between items-center gap-8 relative">
              {/* Step 1 */}
              <div className="flex-1 flex flex-col items-center text-center z-10">
                <div className="w-16 h-16 rounded-full bg-surface-variant border-2 border-primary flex items-center justify-center mb-4">
                  <span className="material-symbols-outlined text-primary text-3xl">waving_hand</span>
                </div>
                <h3 className="font-label-bold text-label-bold text-[#F0F0F8] mb-2">1. Sign</h3>
                <p className="font-body-base text-body-base text-[#F0F0F8]-variant max-w-xs">Perform gestures naturally in front of any standard webcam.</p>
              </div>
              {/* Connecting Line */}
              <div className="hidden md:block absolute top-8 left-1/6 right-1/6 h-[2px] bg-outline-variant -z-0"></div>
              {/* Step 2 */}
              <div className="flex-1 flex flex-col items-center text-center z-10">
                <div className="w-16 h-16 rounded-full bg-surface-variant border-2 border-secondary flex items-center justify-center mb-4">
                  <span className="material-symbols-outlined text-secondary text-3xl">memory</span>
                </div>
                <h3 className="font-label-bold text-label-bold text-[#F0F0F8] mb-2">2. Translate</h3>
                <p className="font-body-base text-body-base text-[#F0F0F8]-variant max-w-xs">Our AI processes spatial data and translates it with high accuracy.</p>
              </div>
              {/* Step 3 */}
              <div className="flex-1 flex flex-col items-center text-center z-10">
                <div className="w-16 h-16 rounded-full bg-surface-variant border-2 border-tertiary-container flex items-center justify-center mb-4">
                  <span className="material-symbols-outlined text-tertiary-container text-3xl">forum</span>
                </div>
                <h3 className="font-label-bold text-label-bold text-[#F0F0F8] mb-2">3. Connect</h3>
                <p className="font-body-base text-body-base text-[#F0F0F8]-variant max-w-xs">Output is delivered instantly as text, voice, or animated avatar.</p>
              </div>
            </div>
          </div>
        </section>

        {/* Social Proof Section */}
        <section className="w-full max-w-container-max mx-auto px-gutter py-20 text-center">
          <h2 className="font-headline-section text-headline-section text-[#F0F0F8] mb-12">Empowering Global Communication</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8 max-w-4xl mx-auto">
            <div className="bg-surface border border-outline-variant rounded-xl p-8 flex flex-col items-center justify-center">
              <span className="font-display-hero text-display-hero text-primary mb-2">10,000+</span>
              <span className="font-label-bold text-label-bold text-[#F0F0F8]-variant uppercase tracking-wider">Translations Daily</span>
            </div>
            <div className="bg-surface border border-outline-variant rounded-xl p-8 flex flex-col items-center justify-center">
              <span className="font-display-hero text-display-hero text-secondary mb-2">85%</span>
              <span className="font-label-bold text-label-bold text-[#F0F0F8]-variant uppercase tracking-wider">Improved Accuracy</span>
            </div>
          </div>
        </section>

        {/* Advanced Features Section */}
        <section className="w-full max-w-[1280px] mx-auto px-gutter py-20 flex flex-col gap-section-gap" id="features">
          <div className="text-center flex flex-col items-center gap-element-gap">
            <h2 className="font-display-hero text-display-hero text-white max-w-3xl">Empowering Communication with Advanced Features</h2>
            <p className="font-body-lg text-body-lg text-[#F0F0F8]-variant max-w-2xl">Discover how our high-performance AI capabilities bridge the gap between Arabic Sign Language and spoken/written communication.</p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-element-gap">
            {/* Real-time Camera Translation (Large Card) */}
            <div className="md:col-span-2 bg-surface-container-low rounded-xl border border-outline-variant p-card-padding shadow-sm hover:border-primary-container/50 hover:shadow-[0_4px_20px_rgba(43,108,238,0.15)] transition-all flex flex-col md:flex-row gap-6 items-center overflow-hidden relative group">
              <div className="flex-1 flex flex-col gap-4 z-10 relative">
                <div className="bg-primary-container/10 p-3 rounded-lg w-fit border border-primary-container/20">
                  <span className="material-symbols-outlined text-primary-container text-3xl" style={{ fontVariationSettings: "'FILL' 1" }}>videocam</span>
                </div>
                <h3 className="font-headline-section text-headline-section text-white">Real-time Camera Translation</h3>
                <p className="font-body-base text-body-base text-[#F0F0F8]-variant">Instantly convert physical Arabic Sign Language gestures into fluid text or natural voice output. Powered by high-speed neural networks designed for real-world application.</p>
              </div>
              <div className="w-full md:w-1/2 h-64 rounded-lg bg-surface-container-high border border-outline-variant overflow-hidden relative">
                <img alt="Camera translation" className="w-full h-full object-cover opacity-80 group-hover:opacity-100 transition-opacity" src={CAM_IMG} />
                <div className="absolute inset-0 bg-gradient-to-t from-surface-container-low to-transparent md:bg-gradient-to-l opacity-60"></div>
              </div>
            </div>
            {/* 3D Avatar Generation */}
            <div className="bg-surface-container-low rounded-xl border border-outline-variant p-card-padding shadow-sm hover:border-primary-container/50 hover:shadow-[0_4px_20px_rgba(43,108,238,0.15)] transition-all flex flex-col gap-4 relative group overflow-hidden">
              <div className="h-40 -mx-card-padding -mt-card-padding mb-4 bg-surface-container-high relative overflow-hidden">
                <img alt="3D Avatar" className="w-full h-full object-cover opacity-70 group-hover:scale-105 transition-transform duration-500" src={AVA_IMG} />
                <div className="absolute inset-0 bg-gradient-to-t from-surface-container-low to-transparent"></div>
              </div>
              <div className="bg-secondary-container/10 p-3 rounded-lg w-fit border border-secondary-container/20 absolute top-card-padding left-card-padding z-10">
                <span className="material-symbols-outlined text-secondary-container text-3xl" style={{ fontVariationSettings: "'FILL' 1" }}>3d_rotation</span>
              </div>
              <h3 className="font-headline-section text-headline-section text-white mt-2 relative z-10">3D Avatar Generation</h3>
              <p className="font-body-base text-body-base text-[#F0F0F8]-variant relative z-10">Translate written or spoken text back into accurate Arabic Sign Language using our highly articulated, lifelike 3D avatars.</p>
            </div>
            {/* Bilingual Support */}
            <div className="bg-surface-container-low rounded-xl border border-outline-variant p-card-padding shadow-sm hover:border-primary-container/50 hover:shadow-[0_4px_20px_rgba(43,108,238,0.15)] transition-all flex flex-col gap-4">
              <div className="bg-tertiary-container/10 p-3 rounded-lg w-fit border border-tertiary-container/20">
                <span className="material-symbols-outlined text-tertiary text-3xl" style={{ fontVariationSettings: "'FILL' 1" }}>translate</span>
              </div>
              <h3 className="font-headline-section text-headline-section text-white">Bilingual Support</h3>
              <p className="font-body-base text-body-base text-[#F0F0F8]-variant">Seamlessly switch between Arabic and English processing. Our AI understands contextual nuances in both languages for flawless bidirectional translation.</p>
              <div className="mt-auto flex gap-2">
                <span className="bg-surface-container-high px-3 py-1 rounded-full text-caption-xs font-caption-xs text-[#F0F0F8] border border-outline-variant">Arabic</span>
                <span className="bg-surface-container-high px-3 py-1 rounded-full text-caption-xs font-caption-xs text-[#F0F0F8] border border-outline-variant">English</span>
              </div>
            </div>
            {/* Community Learning */}
            <div className="md:col-span-2 bg-surface-container-low rounded-xl border border-outline-variant p-card-padding shadow-sm hover:border-primary-container/50 hover:shadow-[0_4px_20px_rgba(43,108,238,0.15)] transition-all flex flex-col gap-4 relative overflow-hidden">
              <div className="absolute -right-20 -bottom-20 w-64 h-64 bg-primary-container/20 rounded-full blur-3xl pointer-events-none"></div>
              <div className="bg-surface-tint/10 p-3 rounded-lg w-fit border border-surface-tint/20">
                <span className="material-symbols-outlined text-surface-tint text-3xl" style={{ fontVariationSettings: "'FILL' 1" }}>groups</span>
              </div>
              <h3 className="font-headline-section text-headline-section text-white">Community Learning Platform</h3>
              <p className="font-body-base text-body-base text-[#F0F0F8]-variant max-w-xl">Join an active, motivating community. Track your linguistic mastery, participate in interactive challenges, and refine your skills alongside peers in a fitness-tracker-style dashboard.</p>
              {/* Mock Data Viz */}
              <div className="mt-4 flex gap-6 items-center bg-surface-container p-4 rounded-lg border border-surface-container-highest max-w-md">
                <div className="relative w-16 h-16 flex items-center justify-center">
                  <svg className="w-full h-full transform -rotate-90" viewBox="0 0 36 36">
                    <path className="text-surface-container-highest" d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831" fill="none" stroke="currentColor" strokeWidth="3"></path>
                    <path className="text-secondary-container" d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831" fill="none" stroke="currentColor" stroke-dasharray="85, 100" stroke-linecap="round" stroke-width="3"></path>
                  </svg>
                  <span className="absolute text-caption-xs font-caption-xs text-white">85%</span>
                </div>
                <div>
                  <div className="font-label-bold text-label-bold text-white">Weekly Goal Met</div>
                  <div className="font-caption-xs text-caption-xs text-[#F0F0F8]-variant">You're making great progress!</div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* About Us Section */}
        <section className="w-full max-w-container-max mx-auto px-gutter py-20 flex flex-col gap-16" id="about">
          <div className="flex flex-col md:flex-row items-center gap-12 pt-8">
            <div className="flex-1 space-y-6">
              <h2 className="font-display-hero text-display-hero text-white">Bridging the Gap Through Innovation</h2>
              <p className="font-body-lg text-body-lg text-[#F0F0F8]-variant">
                Arabic SignAI is dedicated to breaking down communication barriers for the deaf and hard of hearing community across the Arab world. By leveraging cutting-edge artificial intelligence, we transform real-time sign language into text and voice, fostering an inclusive society where every voice is understood.
              </p>
              <div className="flex gap-4 pt-4">
                <button
                  onClick={() => nav('/contact')}
                  className="bg-surface-variant text-[#F0F0F8] hover:bg-surface-container-high transition-all px-6 py-3 rounded-lg font-label-bold border border-outline-variant flex items-center gap-2"
                >
                  <span className="cursor-pointer">Contact Team</span>
                </button>
              </div>
            </div>
            <div className="flex-1 w-full relative h-[400px] rounded-xl overflow-hidden border border-outline-variant shadow-lg">
              <img alt="Diverse team collaborating" className="object-cover w-full h-full opacity-80" src={TEAM_IMG} />
              <div className="absolute inset-0 bg-gradient-to-t from-background via-background/20 to-transparent"></div>
            </div>
          </div>
          <div className="space-y-8">
            <div className="text-center space-y-2">
              <h3 className="font-headline-section text-headline-section text-white">The Engine of Inclusion</h3>
              <p className="font-body-base text-body-base text-[#F0F0F8]-variant max-w-2xl mx-auto">
                Our platform is built on advanced neural networks specifically trained on regional Arabic sign language variations, ensuring high fidelity and contextual accuracy.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {/* Card 1 */}
              <div className="bg-surface-container-low rounded-xl border border-outline-variant p-6 flex flex-col gap-4 shadow-sm hover:border-primary/50 hover:shadow-md transition-all">
                <div className="w-12 h-12 bg-primary-container/20 text-primary-container rounded-lg flex items-center justify-center">
                  <span className="material-symbols-outlined icon-fill" style={{ fontVariationSettings: "'FILL' 1" }}>model_training</span>
                </div>
                <h4 className="font-label-bold text-label-bold text-white text-lg">Real-Time Recognition</h4>
                <p className="font-body-base text-body-base text-[#F0F0F8]-variant">
                  Utilizing state-of-the-art computer vision to capture and interpret hand gestures, facial expressions, and body language instantly.
                </p>
              </div>
              {/* Card 2 (Spans 2 columns on desktop) */}
              <div className="bg-surface-container-low rounded-xl border border-outline-variant p-6 flex flex-col gap-4 shadow-sm hover:border-primary/50 hover:shadow-md transition-all md:col-span-2 relative overflow-hidden">
                <div className="relative z-10 flex flex-col h-full justify-center space-y-4 max-w-lg">
                  <div className="w-12 h-12 bg-secondary-container/20 text-secondary-container rounded-lg flex items-center justify-center">
                    <span className="material-symbols-outlined icon-fill" style={{ fontVariationSettings: "'FILL' 1" }}>3d_rotation</span>
                  </div>
                  <h4 className="font-label-bold text-label-bold text-white text-lg">Expressive 3D Avatars</h4>
                  <p className="font-body-base text-body-base text-[#F0F0F8]-variant">
                    Our proprietary 3D rendering engine translates text or voice back into fluid, natural-looking sign language via highly detailed avatars, closing the communication loop completely.
                  </p>
                </div>
                <div className="absolute right-0 top-0 bottom-0 w-1/3 opacity-30 pointer-events-none hidden md:block bg-gradient-to-l from-primary-container/20 to-transparent"></div>
              </div>
              {/* Card 3 (Spans 2 columns on desktop) */}
              <div className="bg-surface-container-low rounded-xl border border-outline-variant p-6 flex flex-col gap-4 shadow-sm hover:border-primary/50 hover:shadow-md transition-all md:col-span-2 relative overflow-hidden">
                <div className="relative z-10 flex flex-col h-full justify-center space-y-4 max-w-lg">
                  <div className="w-12 h-12 bg-tertiary-container/20 text-tertiary-container rounded-lg flex items-center justify-center">
                    <span className="material-symbols-outlined icon-fill" style={{ fontVariationSettings: "'FILL' 1" }}>public</span>
                  </div>
                  <h4 className="font-label-bold text-label-bold text-white text-lg">Dialect Awareness</h4>
                  <p className="font-body-base text-body-base text-[#F0F0F8]-variant">
                    Arabic sign language varies vastly by region. Our AI is trained to recognize nuanced dialectical differences, providing localized accuracy across borders.
                  </p>
                </div>
              </div>
              {/* Card 4 */}
              <div className="bg-surface-container-low rounded-xl border border-outline-variant p-6 flex flex-col gap-4 shadow-sm hover:border-primary/50 hover:shadow-md transition-all">
                <div className="w-12 h-12 bg-error-container/20 text-error rounded-lg flex items-center justify-center">
                  <span className="material-symbols-outlined icon-fill" style={{ fontVariationSettings: "'FILL' 1" }}>security</span>
                </div>
                <h4 className="font-label-bold text-label-bold text-white text-lg">Privacy First</h4>
                <p className="font-body-base text-body-base text-[#F0F0F8]-variant">
                  All visual data is processed securely with strict anonymization protocols. Your communication remains yours.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* CTA Section */}
        <section className="w-full bg-gradient-to-b from-surface to-surface-container-low py-24">
          <div className="max-w-3xl mx-auto px-gutter text-center">
            <h2 className="font-display-hero text-display-hero text-[#F0F0F8] mb-6">Join the Communication Revolution</h2>
            <p className="font-body-lg text-body-lg text-[#F0F0F8]-variant mb-8">Start translating today and help us break down barriers with Arabic SignAI.</p>
            <button
              onClick={goSignup}
              className="bg-primary-container text-on-primary-container px-8 py-4 rounded-lg font-label-bold text-label-bold text-lg hover:shadow-[0_0_20px_rgba(43,108,238,0.6)] transition-all"
            >
              Get Started
            </button>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="bg-slate-950 full-width bottom border-t border-white/[0.06] no shadows w-full px-8 py-12 max-w-[1280px] mx-auto flex flex-col md:flex-row justify-between items-center gap-6">
        <div className="text-xl font-bold text-slate-200">
          Arabic SignAI
        </div>
        <nav className="flex flex-wrap justify-center gap-6 font-lexend text-sm text-[#8888A0]">
          <a
            onClick={scrollToSection('features')}
            className="text-slate-500 hover:text-white transition-colors focus:ring-2 focus:ring-blue-500 cursor-pointer"
            href="#features"
          >
            Features
          </a>
          <a
            onClick={scrollToSection('about')}
            className="text-slate-500 hover:text-white transition-colors focus:ring-2 focus:ring-blue-500 cursor-pointer"
            href="#about"
          >
            About Us
          </a>
          <a
            onClick={(e) => { e.preventDefault(); nav('/privacy-policy'); }}
            className="text-slate-500 hover:text-white transition-colors focus:ring-2 focus:ring-blue-500 cursor-pointer"
            href="/privacy-policy"
          >
            Privacy Policy
          </a>
          <a
            onClick={(e) => { e.preventDefault(); nav('/terms-of-service'); }}
            className="text-slate-500 hover:text-white transition-colors focus:ring-2 focus:ring-blue-500 cursor-pointer"
            href="/terms-of-service"
          >
            Terms of Service
          </a>
          <a
            onClick={(e) => { e.preventDefault(); nav('/contact'); }}
            className="text-slate-500 hover:text-white transition-colors focus:ring-2 focus:ring-blue-500 cursor-pointer"
            href="/contact"
          >
            Contact Us
          </a>
          <a
            onClick={(e) => { e.preventDefault(); nav('/team'); }}
            className="text-slate-500 hover:text-white transition-colors focus:ring-2 focus:ring-blue-500 cursor-pointer"
            href="/team"
          >
            Team
          </a>
        </nav>
        <div className="font-lexend text-sm text-[#8888A0]">
          © 2026 Arabic SignAI. Engineered for linguistic mastery.
        </div>
      </footer>
    </div>
  );
}
