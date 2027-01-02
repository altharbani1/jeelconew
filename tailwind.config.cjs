module.exports = {
      content: ['./index.html', './*.tsx', './{components,lib,contexts,services}/**/*.{ts,tsx}'],
      theme: {
        extend: {
          fontFamily: {
            sans: ['Cairo Variable', 'sans-serif'],
          },
          colors: {
            // Approved JEELCO identity tokens (C-09). Use these classes
            // (text-brand-navy, bg-brand-teal, ...) instead of literal hex.
            brand: {
              navy: '#1b2b5b',
              teal: '#087474',
              'teal-dark': '#065f5b',
              ink: '#14202e',
              'navy-soft': '#b9c6e4',
              'navy-pale': '#d7e0f2',
              surface: '#eef1f3',
              'teal-soft': '#eef6f6',
            },
            jilco: {
              50: '#f0f9ff',
              100: '#e0f2fe',
              200: '#bae6fd',
              300: '#7dd3fc',
              400: '#38bdf8',
              500: '#0ea5e9',
              600: '#0284c7',
              700: '#0369a1',
              800: '#075985',
              900: '#0c4a6e',
              950: '#082f49',
            },
            gold: {
              50: '#fffbeb',
              100: '#fef3c7',
              200: '#fde68a',
              300: '#fcd34d',
              400: '#fbbf24',
              500: '#f59e0b',
              600: '#d97706',
              700: '#b45309',
              800: '#92400e',
              900: '#78350f',
            }
          }
        }
      }
    };
