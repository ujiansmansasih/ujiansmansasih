/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['var(--font-inter)', 'sans-serif'],
        heading: ['var(--font-poppins)', 'sans-serif'],
      },
      colors: {
        brand: {
          DEFAULT: '#297bbf',
          light: '#4590cf',
          dark: '#1f6198',
        },
        blue: {
          50: '#eff6fc',
          100: '#dcebf8',
          200: '#b9d8f1',
          300: '#8bbde7',
          400: '#4c94d2',
          500: '#297bbf',
          600: '#236ca9',
          700: '#1c588b',
          800: '#16466f',
          900: '#113657',
          950: '#0a2238',
        },
      },
      animation: {
        'fade-in': 'fadeIn 0.4s cubic-bezier(0.4, 0, 0.2, 1) forwards',
      },
      keyframes: {
        fadeIn: {
          from: { opacity: '0', transform: 'translateY(10px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
      },
    },
  },
  plugins: [],
};
