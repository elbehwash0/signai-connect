import { useNavigate } from 'react-router-dom';

const teamMembers = [
  {
    name: 'Amr Mohsen',
    role: 'Back-End Developer',
    desc: 'Architecting the robust, low-latency infrastructure required for real-time sign language translation and seamless user experiences.',
    img: 'https://lh3.googleusercontent.com/aida-public/AB6AXuCAE6a3VHDMArbCpY6xKFmLWPH0WrfHw3j92jY1M5fvl11_WArTn19HaUlrnAflxQkA_Uds7Pb9IZ-2DlZdlDkXc8IrAPWe5S1J7bq_JEZ5_uWqWvyZ9F-4mzW3-fPORtTt6UX-2FJeMKX-2-higGCBdC6sPE3fUHs047GvEOuYxU0sQc4TwR8s8xnwe-9EFSrDXe79HNeu7ELiFmI4hLltl34jYn4RflkUEi4vH9S8vDFhq4fp4LHTSuFBg1vUnn0ysvcKxYownoY',
    accent: 'primary',
    hoverBorder: 'hover:border-blue-500/50',
    glowColor: 'rgba(43,108,238,0.1)',
    glowHoverColor: 'rgba(43,108,238,0.2)',
    badgeColor: 'rgba(43,108,238,0.2)',
    badgeBorder: 'rgba(178,197,255,0.3)',
    badgeText: '#b2c5ff',
    icons: ['link', 'code'],
  },
  {
    name: 'Mohamed Hassanin',
    role: 'Back-End Developer',
    desc: 'Developing advanced computer vision models tailored specifically for the nuances of Arabic Sign Language gestures.',
    img: 'https://lh3.googleusercontent.com/aida-public/AB6AXuDNqxnTpOl6UOcxepwMCVLKBOiYOWcZcXK37kH2Bf169OgMZsB_wNC55KUUbawTpiPqhqU7feyfLc9WILSGLyMuO8ZV22ztT9ha5RLDkTuCEmBZuBHirn2GflRMN9uUbKffXm-uYhC7P0EUuTRo_XlhDFxfGOQ2726IXMNMsRys_H2NFs6AJXHk1RXLzQJj0ItSj9PetHMRCzwKk9GWJTi65qI23Rg-OxzzC1nk3k_4S-BX6llf_C07y22G7tK1NdC9E89K-a2SlDg',
    accent: 'secondary',
    hoverBorder: 'hover:border-green-400/50',
    glowColor: 'rgba(1,216,92,0.1)',
    glowHoverColor: 'rgba(1,216,92,0.2)',
    badgeColor: 'rgba(1,216,92,0.2)',
    badgeBorder: 'rgba(67,245,117,0.3)',
    badgeText: '#43f575',
    icons: ['link', 'data_object'],
  },
  {
    name: 'Ezz Muharam',
    role: 'Front-End Developer',
    desc: 'Bridging the gap between software prediction and hardware execution, ensuring precise synchronization and feedback loops.',
    img: 'https://lh3.googleusercontent.com/aida-public/AB6AXuAFy4Qzl5oFkx8Fzwtu_VxEbN6YnIORa841ySExnPD4apnrBJxS7Gge3EN_VUPiMobBClW5Ya5cJ_IbZdMU-f_98oJ0uwvU9IY0JcrIntW-xE2kfa_FnSf6PBZL48L-WRcS9a7ccwaM6cHqI3eHP-vRwrSmGejye9jSSKWREUUAIfaTP7TEeZiCqacMx7X1ICqcBx5a6SUaKT1OZbAtV3cmJR2VWVvBkqL1v2U9wl30ESHmZdCMtynVpE_Ij7fTWCdJN1EMeIlOsvo',
    accent: 'tertiary',
    hoverBorder: 'hover:border-purple-400/50',
    glowColor: 'rgba(132,84,238,0.1)',
    glowHoverColor: 'rgba(132,84,238,0.2)',
    badgeColor: 'rgba(132,84,238,0.2)',
    badgeBorder: 'rgba(208,188,255,0.3)',
    badgeText: '#d0bcff',
    icons: ['link', 'memory'],
  },
  {
    name: 'Abdallah Mohamed',
    role: 'AI Specialist',
    desc: 'Applying state-of-the-art deep learning architectures to optimize sign recognition accuracy and processing speed.',
    img: 'https://lh3.googleusercontent.com/aida-public/AB6AXuCAE6a3VHDMArbCpY6xKFmLWPH0WrfHw3j92jY1M5fvl11_WArTn19HaUlrnAflxQkA_Uds7Pb9IZ-2DlZdlDkXc8IrAPWe5S1J7bq_JEZ5_uWqWvyZ9F-4mzW3-fPORtTt6UX-2FJeMKX-2-higGCBdC6sPE3fUHs047GvEOuYxU0sQc4TwR8s8xnwe-9EFSrDXe79HNeu7ELiFmI4hLltl34jYn4RflkUEi4vH9S8vDFhq4fp4LHTSuFBg1vUnn0ysvcKxYownoY',
    accent: 'primary',
    hoverBorder: 'hover:border-blue-500/50',
    glowColor: 'rgba(43,108,238,0.1)',
    glowHoverColor: 'rgba(43,108,238,0.2)',
    badgeColor: 'rgba(43,108,238,0.2)',
    badgeBorder: 'rgba(178,197,255,0.3)',
    badgeText: '#b2c5ff',
    icons: ['link', 'code'],
  },
  {
    name: 'Ali Emad',
    role: 'AI Specialist',
    desc: 'Curating and analyzing extensive datasets to train intelligent systems for broader dialect and expression coverage.',
    img: 'https://lh3.googleusercontent.com/aida-public/AB6AXuDNqxnTpOl6UOcxepwMCVLKBOiYOWcZcXK37kH2Bf169OgMZsB_wNC55KUUbawTpiPqhqU7feyfLc9WILSGLyMuO8ZV22ztT9ha5RLDkTuCEmBZuBHirn2GflRMN9uUbKffXm-uYhC7P0EUuTRo_XlhDFxfGOQ2726IXMNMsRys_H2NFs6AJXHk1RXLzQJj0ItSj9PetHMRCzwKk9GWJTi65qI23Rg-OxzzC1nk3k_4S-BX6llf_C07y22G7tK1NdC9E89K-a2SlDg',
    accent: 'secondary',
    hoverBorder: 'hover:border-green-400/50',
    glowColor: 'rgba(1,216,92,0.1)',
    glowHoverColor: 'rgba(1,216,92,0.2)',
    badgeColor: 'rgba(1,216,92,0.2)',
    badgeBorder: 'rgba(67,245,117,0.3)',
    badgeText: '#43f575',
    icons: ['link', 'data_object'],
  },
];

export default function TeamPage() {
  const navigate = useNavigate();

  return (
    <div className="min-h-screen flex flex-col" style={{ backgroundColor: '#11131b', color: '#e1e2ed', fontFamily: 'Lexend, sans-serif' }}>
      {/* TopNavBar */}
      <nav className="sticky top-0 z-50 w-full border-b border-white/[0.06] shadow-sm" style={{ backgroundColor: 'rgba(16,22,34,0.8)', backdropFilter: 'blur(12px)' }}>
        <div className="flex justify-between items-center h-16 px-6 mx-auto w-full" style={{ maxWidth: '1280px' }}>
          <div
            className="text-xl font-black tracking-tighter text-slate-100 flex items-center gap-2 cursor-pointer"
            onClick={() => navigate('/')}
          >
            Arabic SignAI
          </div>
          <div className="hidden md:flex gap-8 text-sm font-medium tracking-wide">
            <button
              className="flex items-center px-2 pb-1 border-b-2"
              style={{ color: '#2b6cee', borderColor: '#2b6cee' }}
            >
              Team
            </button>
            <button
              onClick={() => navigate('/contact')}
              className="text-[#8888A0] hover:bg-white/[0.04]/50 rounded-lg transition-all active:scale-95 flex items-center px-2"
              onMouseEnter={e => (e.currentTarget.style.color = '#2b6cee')}
              onMouseLeave={e => (e.currentTarget.style.color = '')}
            >
              Contact
            </button>
            <button
              onClick={() => navigate('/privacy-policy')}
              className="text-[#8888A0] hover:bg-white/[0.04]/50 rounded-lg transition-all active:scale-95 flex items-center px-2"
              onMouseEnter={e => (e.currentTarget.style.color = '#2b6cee')}
              onMouseLeave={e => (e.currentTarget.style.color = '')}
            >
              Privacy Policy
            </button>
            <button
              onClick={() => navigate('/#features')}
              className="text-[#8888A0] hover:bg-white/[0.04]/50 rounded-lg transition-all active:scale-95 flex items-center px-2"
              onMouseEnter={e => (e.currentTarget.style.color = '#2b6cee')}
              onMouseLeave={e => (e.currentTarget.style.color = '')}
            >
              Features
            </button>
          </div>
          <div className="flex items-center gap-4">
            <button
              onClick={() => navigate('/signup')}
              className="text-white px-4 py-2 rounded-lg text-sm font-medium tracking-wide transition-colors active:scale-95"
              style={{ backgroundColor: '#2b6cee', boxShadow: '0 0 15px rgba(43,108,238,0.3)' }}
              onMouseEnter={e => (e.currentTarget.style.backgroundColor = '#3b82f6')}
              onMouseLeave={e => (e.currentTarget.style.backgroundColor = '#2b6cee')}
            >
              Get Started
            </button>
          </div>
        </div>
      </nav>

      {/* Main */}
      <main className="flex-grow w-full mx-auto px-6 pt-20 pb-10" style={{ maxWidth: '1280px' }}>
        {/* Hero */}
        <section className="text-center mb-24 relative">
          <div
            className="absolute top-1/2 left-1/2 pointer-events-none -z-10 rounded-full"
            style={{ transform: 'translate(-50%,-50%)', width: '24rem', height: '24rem', background: 'rgba(43,108,238,0.1)', filter: 'blur(100px)' }}
          />
          <h1 className="text-4xl font-black text-slate-100 mb-6" style={{ letterSpacing: '-0.02em' }}>
            The Engineers Behind Arabic SignAI
          </h1>
          <p className="text-lg text-[#8888A0] max-w-2xl mx-auto leading-relaxed">
            Breaking barriers in communication through high-performance linguistic mastery. Meet the cross-functional team driving the future of cognitive technology.
          </p>
        </section>

        {/* Team Grid */}
        <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-6 gap-8 mb-32">
          {teamMembers.map((member, idx) => (
            <div
              key={member.name}
              className={`${idx < 3 ? 'lg:col-span-2' : idx === 3 ? 'lg:col-start-2 lg:col-span-2' : 'lg:col-span-2'} rounded-xl border border-slate-700 relative overflow-hidden group transition-colors duration-300 shadow-sm`}
              style={{ backgroundColor: '#1d1f27', padding: '1.5rem' }}
              onMouseEnter={e => {
                (e.currentTarget as HTMLDivElement).style.borderColor = member.badgeText + '80';
                (e.currentTarget as HTMLDivElement).style.boxShadow = '0 8px 30px rgba(0,0,0,0.12)';
              }}
              onMouseLeave={e => {
                (e.currentTarget as HTMLDivElement).style.borderColor = '';
                (e.currentTarget as HTMLDivElement).style.boxShadow = '';
              }}
            >
              {/* Glow orb */}
              <div
                className="absolute -top-12 -right-12 w-40 h-40 rounded-full transition-all"
                style={{ background: member.glowColor, filter: 'blur(40px)' }}
              />
              <div className="flex flex-col items-center relative z-10">
                <div className="w-28 h-28 rounded-full overflow-hidden mb-6 relative border-2 border-white/[0.06]" style={{ boxShadow: '0 0 20px rgba(0,0,0,0.5)' }}>
                  <img src={member.img} alt={member.name} className="w-full h-full object-cover" />
                </div>
                <h3 className="text-2xl font-bold text-slate-100 mb-2">{member.name}</h3>
                <span
                  className="px-4 py-1.5 rounded-full mb-6 tracking-wide text-xs font-semibold border"
                  style={{ backgroundColor: member.badgeColor, color: member.badgeText, borderColor: member.badgeBorder }}
                >
                  {member.role}
                </span>
                <p className="text-base text-[#8888A0] text-center mb-6 line-clamp-3">{member.desc}</p>
                <div className="flex gap-3 text-[#8888A0]">
                  {member.icons.map((icon) => (
                    <a
                      key={icon}
                      href="#"
                      className="p-2 rounded-full border border-slate-600 flex items-center justify-center w-10 h-10 transition-colors"
                      style={{ backgroundColor: '#32343d' }}
                      onMouseEnter={e => (e.currentTarget.style.color = member.badgeText)}
                      onMouseLeave={e => (e.currentTarget.style.color = '')}
                    >
                      <span className="material-symbols-outlined text-lg">{icon}</span>
                    </a>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </section>

        {/* Tech Stack Banner */}
        <section className="pt-16 border-t border-slate-700 mt-16 max-w-4xl mx-auto">
          <h3 className="text-center text-sm font-semibold text-slate-500 mb-8 uppercase tracking-widest opacity-80">Powered By</h3>
          <div className="flex flex-wrap justify-center gap-4 md:gap-8">
            {[
              { label: 'Python', color: '#3b82f6' },
              { label: 'React', color: '#22d3ee' },
              { label: 'Django', color: '#10b981' },
              { label: 'MATLAB', color: '#f97316' },
            ].map(tech => (
              <div
                key={tech.label}
                className="px-6 py-3 rounded-full border border-slate-700 shadow-sm flex items-center gap-2 transition-colors"
                style={{ backgroundColor: '#373941' }}
                onMouseEnter={e => ((e.currentTarget as HTMLDivElement).style.backgroundColor = '#32343d')}
                onMouseLeave={e => ((e.currentTarget as HTMLDivElement).style.backgroundColor = '#373941')}
              >
                <span className="w-3 h-3 rounded-full" style={{ backgroundColor: tech.color }} />
                <span className="text-sm font-semibold text-slate-100">{tech.label}</span>
              </div>
            ))}
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="w-full border-t border-white/[0.06] mt-20" style={{ backgroundColor: '#101622' }}>
        <div className="py-12 px-6 mx-auto flex flex-col md:flex-row justify-between items-center gap-6" style={{ maxWidth: '1280px' }}>
          <div className="text-lg font-bold text-slate-200">
            © 2026 SignAI Velocity. High-performance linguistic mastery.
          </div>
          <div className="flex flex-wrap justify-center md:justify-end gap-6 text-xs md:text-sm text-[#8888A0]">
            <button onClick={() => navigate('/privacy-policy')} className="text-slate-500 transition-colors hover:-translate-y-0.5 duration-200" onMouseEnter={e => (e.currentTarget.style.color = '#2b6cee')} onMouseLeave={e => (e.currentTarget.style.color = '')}>Privacy Policy</button>
            <button onClick={() => navigate('/terms-of-service')} className="text-slate-500 transition-colors hover:-translate-y-0.5 duration-200" onMouseEnter={e => (e.currentTarget.style.color = '#2b6cee')} onMouseLeave={e => (e.currentTarget.style.color = '')}>Terms of Service</button>
            <button onClick={() => navigate('/cookie-policy')} className="text-slate-500 transition-colors hover:-translate-y-0.5 duration-200" onMouseEnter={e => (e.currentTarget.style.color = '#2b6cee')} onMouseLeave={e => (e.currentTarget.style.color = '')}>Cookie Policy</button>
            <button onClick={() => navigate('/accessibility')} className="text-slate-500 transition-colors hover:-translate-y-0.5 duration-200" onMouseEnter={e => (e.currentTarget.style.color = '#2b6cee')} onMouseLeave={e => (e.currentTarget.style.color = '')}>Accessibility</button>
            <button onClick={() => navigate('/contact')} className="text-slate-500 transition-colors hover:-translate-y-0.5 duration-200" onMouseEnter={e => (e.currentTarget.style.color = '#2b6cee')} onMouseLeave={e => (e.currentTarget.style.color = '')}>Contact Support</button>
          </div>
        </div>
      </footer>
    </div>
  );
}
