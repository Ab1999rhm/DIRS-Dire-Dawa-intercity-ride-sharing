# DIRS - Digital Intercity and Ride Sharing System

DIRS is a full-stack ride-sharing application for Dire Dawa, Ethiopia. It brings passengers, drivers, and administrators into one responsive web application.

The application supports:

- In-city and intercity ride booking
- Shared intercity trips and seat selection
- Real-time driver and trip updates
- Driver onboarding and document verification
- Cash, wallet, Telebirr, and Chapa payments
- Driver earnings and withdrawal requests
- Passenger history, favorites, profiles, and wallet
- Safety alerts, support, notifications, and trip sharing
- Administrative monitoring, reporting, analytics, tariffs, places, and system configuration

## Live Services

- **Web application:** https://dirs-dire-dawa-intercity-ride-shari-psi.vercel.app/
- **Backend API:** https://dirs-dire-dawa-intercity-ride-sharing.onrender.com/api
- **Health check:** https://dirs-dire-dawa-intercity-ride-sharing.onrender.com/api/health

The frontend is deployed on Vercel and the backend is deployed on Render. The backend uses MongoDB Atlas in production.

## Who Uses DIRS

### Passenger

A passenger requests rides, follows the assigned driver, pays for completed trips, and manages trip history.

### Driver

A driver registers, submits identity and vehicle documents, waits for administrator approval, goes online, accepts requests, updates trip status, and manages earnings.

### Administrator

An administrator verifies drivers, monitors live operations, manages users and trips, handles safety incidents, reviews reports and analytics, and configures platform settings.

---

# Passenger Manual

## 1. Create a Passenger Account

1. Open the DIRS web application.
2. Select **Register**.
3. Choose the **Passenger** account type.
4. Enter your first name, last name, phone number, email address, and password.
5. Submit the registration form.
6. Enter the six-digit OTP sent to your email.
7. After verification, the application opens the passenger dashboard.

The OTP is required before account creation is completed. If the email is not received, use **Resend OTP** after the resend timer expires.

## 2. Sign In

1. Select **Login**.
2. Enter your registered phone number and password.
3. After login, the application opens the passenger dashboard automatically.

The application sends a user to the correct dashboard according to their role: passenger, driver, or administrator.

## 3. Request an In-City Ride

1. On the passenger dashboard, enter a pickup location.
2. Select a suggested pickup address.
3. Enter a drop-off location.
4. Select a suggested drop-off address.
5. Confirm that the ride type is **Intra-City**.
6. Choose a vehicle category such as Bajaj, Car, or Minivan.
7. Review the fare breakdown.
8. Select the payment method.
9. Confirm the booking.

The application searches for available nearby drivers that support the selected ride type and vehicle category.

## 4. Request an Intercity Ride

1. Open the **Intercity** option.
2. Enter a pickup location in or near Dire Dawa.
3. Select an intercity destination.
4. Choose a supported vehicle category.
5. Review the route, fare, and passenger count.
6. Confirm the request.

For shared intercity vehicles such as a minibus or bus:

- Select the required passenger seats.
- Review the seat availability.
- Confirm the reservation.
- Keep the ticket or booking reference for the trip.

## 5. Follow a Driver

After a driver accepts:

- The passenger sees the driver's name, vehicle, plate number, and rating.
- The pickup and trip status are shown on the dashboard.
- The passenger can follow the driver's live location.
- The passenger can call or chat with the driver where those features are available.
- The trip progresses through driver arrival, trip start, and trip completion.

If no compatible driver is found, the application explains why and may show alternative vehicle types that are available.

## 6. Cancel a Ride

1. Open the active booking.
2. Select **Cancel**.
3. Confirm the cancellation.

Pending requests are cancelled through the ride-request cancellation flow. Accepted trips are cancelled through the trip cancellation flow. A completed or already cancelled trip cannot be cancelled again.

## 7. Pay for a Completed Trip

1. When the trip is completed, open the payment section.
2. Review the fare and payment breakdown.
3. Choose one of the available payment methods:
   - **Cash:** Pay the driver directly.
   - **Wallet:** Pay from the passenger wallet.
   - **Telebirr:** Start the Telebirr payment flow.
   - **Chapa:** Open the Chapa checkout.
4. Complete the selected payment flow.

For Chapa, the payment is pending until Chapa confirms it. The passenger can return to the trip detail page and check the payment status. The driver wallet is credited only after a successful and verified payment.

## 8. Passenger History and Wallet

The passenger menu provides:

- **History:** Completed, active, and cancelled trips
- **Favorites:** Saved places and frequent routes
- **Wallet:** Wallet balance, top-up, and transaction history
- **Profile:** Personal details, password, language, theme, and preferences

## 9. Safety and Support

Passengers can:

- Send an SOS alert with their current location
- Contact support
- Share a trip or ticket
- Review trip details and report problems

An SOS alert should be used for an emergency. The application sends the alert to the system and administrators for response.

---

# Driver Manual

## 1. Create a Driver Account

1. Open the DIRS web application.
2. Select **Register**.
3. Choose the **Driver** account type.
4. Enter personal details, phone number, email address, and password.
5. Verify the six-digit email OTP.
6. Complete the driver document and vehicle onboarding form.

The driver must submit:

- Driver license number and expiry date
- License photo
- National ID photo
- National ID number
- Vehicle libre
- Commercial insurance photo
- Police clearance photo
- Vehicle photo
- Vehicle registration photo
- Vehicle insurance photo
- Vehicle make, model, year, color, plate number, capacity, and service area

The account remains pending until an administrator approves the driver and vehicle.

## 2. Wait for Admin Verification

After document submission:

- The driver profile is marked as pending.
- The driver cannot operate as a verified online driver until approval.
- The administrator reviews the documents and vehicle details.
- The driver can return to the registration/onboarding page to replace incomplete or rejected documents.

The driver dashboard displays the verification status.

## 3. Open the Driver Dashboard

After approval:

1. Sign in with the driver account.
2. Open the driver dashboard.
3. Check the vehicle card and verification status.
4. Make sure location permission is enabled.

The dashboard shows:

- Online/offline status
- Current service type
- Active trip
- Vehicle information
- Earnings summary
- Ride requests
- Trip history

## 4. Go Online

1. Select **Go Online**.
2. Confirm the service type:
   - **In-City**
   - **Intercity**
   - **Both**
3. For intercity service, select the intended destination city.
4. Keep location access enabled.

The backend records the driver's current location and availability. A driver is considered available only when the account is active, online, approved, and not already on a trip.

## 5. Receive and Accept a Ride

When a passenger requests a compatible ride:

1. Review the pickup address and drop-off address.
2. Review the fare and vehicle requirement.
3. Select **Accept** or **Decline**.

If multiple drivers receive the request, the first driver to accept is assigned. The other drivers are notified that the request is no longer available.

## 6. Complete a Trip

The driver updates the trip through these statuses:

1. **Driver Arriving:** Travel to the pickup location.
2. **Driver Arrived:** Confirm arrival at pickup.
3. **In Progress:** Start the trip after the passenger boards.
4. **Completed:** End the trip after reaching the destination.

The passenger receives live trip status updates. The driver should not mark a trip complete before the passenger reaches the destination.

## 7. Earnings and Wallet

The driver earnings page shows:

- Available balance
- Total earnings
- Completed trip earnings
- Pending and completed payment records
- Withdrawal history

When a passenger pays:

- The payment must be completed and verified.
- The platform fee and payment charges are deducted according to the configured payment breakdown.
- The driver's net earnings are credited to the available balance.
- Pending payments are not shown as completed earnings.

## 8. Withdraw Earnings

1. Open the driver earnings or wallet page.
2. Select **Withdraw**.
3. Enter the amount and payout details.
4. Submit the withdrawal request.
5. Wait for administrator approval and Chapa payout processing.

The application records the withdrawal status and notifies the driver when it is approved, completed, or failed.

## 9. Driver Vehicle

The vehicle page allows the driver to review vehicle details and update permitted information. Major changes or document changes may require administrator review.

## 10. Driver Profile

The driver profile contains:

- Personal details
- Verification status
- Service area
- Vehicle details
- Notification and language preferences

---

# Administrator Manual

Administrator accounts are provisioned or created through the backend/admin setup process. The registration page is for passenger and driver accounts only.

## 1. Sign In as Administrator

1. Open the DIRS web application.
2. Sign in with the administrator account.
3. The application automatically opens `/admin`.

## 2. Admin Dashboard

The dashboard provides a summary of:

- Total users
- Active and online drivers
- Passenger activity
- Trips today and active trips
- Completed trips
- Revenue and payment activity
- Recent SOS alerts
- Recent system activity

Use the dashboard for a quick operational overview.

## 3. Driver Management

Open **Driver Management** to:

- Review pending, approved, and rejected drivers
- Inspect license, national ID, insurance, police clearance, vehicle, and registration documents
- Approve a driver
- Reject a driver with a reason
- Review service type and vehicle details
- Monitor driver availability and current trip status

Approval requires the required driver and vehicle documents. Do not approve a driver if documents are missing, expired, unreadable, or inconsistent.

## 4. Passenger Management

Open **Passenger Management** to:

- Search and review passenger accounts
- Check account status and activity
- Review trip history
- Inspect wallet or account details
- Suspend or manage accounts where the operational policy requires it

## 5. Trip Management

Open **Trip Management** to:

- Review pending, active, completed, and cancelled trips
- Inspect pickup, drop-off, passenger, driver, vehicle, fare, and status
- Reassign a driver where permitted
- Cancel or complete a trip for operational reasons
- Resolve trip-related issues

Administrative trip actions must be used carefully because they affect live ride state, driver availability, and payment eligibility.

## 6. Intercity Management

Open **Intercity** and use the **Intercity Setup Wizard** to configure a complete route in one ordered workflow:

1. Create or select the exact destination label and terminal.
2. Create or select the intercity vehicle category.
3. Register or select the fleet vehicle and approved driver.
4. Configure the seat map for future trips.
5. Configure the intercity tariff for the selected zone and category.
6. Set departure time, estimated arrival, seat hold duration, and baggage policy.
7. Review the readiness checklist and schedule the trip.

The wizard uses the exact passenger-facing destination label. For example, use `Adama (Nazret)` rather than `Adama, Ethiopia`.

The older standalone Places and Tariffs pages are redirected to the Intercity setup workflow so administrators do not need to switch pages for scheduled intercity setup.

The Intercity page also provides:

- Create and manage shared intercity trips
- Assign approved vehicles and drivers
- Set departure time, destination, fare per seat, and capacity
- Review seat reservations
- Reassign a driver
- Complete or cancel a shared trip

## 7. Real-Time Monitoring

The monitoring page shows:

- Online drivers
- Available and busy drivers
- Active trips
- Booking queue
- Live operational status

Use it to identify blocked requests, unavailable drivers, or trips that have not progressed.

## 8. Safety and SOS

Open **Safety / SOS** to:

- Review incoming emergency alerts
- See the passenger and location
- Call or contact the passenger
- Mark incidents as handled
- Record safety notes and resolution status

Emergency alerts should be handled according to the organization's safety procedure.

## 9. Analytics and Reports

The analytics pages provide:

- Trip and completion trends
- Revenue and fare summaries
- Payment-method distribution
- Driver performance
- Passenger activity
- Wait time and response time
- Operational and financial metrics

Reports can be used to review platform performance, identify trends, and export or summarize operational data.

## 10. Tariffs and Platform Settings

Administrators can configure:

- In-city and intercity base fares
- Per-kilometer and per-minute rates
- Minimum fares
- Platform commission
- Chapa tax and processing fee settings
- Surge or service pricing
- Vehicle categories and capacities
- Service zones and places
- Localization and platform preferences

After changing pricing, verify the configuration and test a booking because existing trips retain their recorded fare.

## 11. Places and Destinations

The places management page supports:

- In-city locations
- Intercity destinations
- Place labels and coordinates
- Active/inactive places
- Sorting and destination matching

Correct place labels are important because the passenger app uses them to classify a ride as in-city or intercity.

## 12. Notifications and Content

Administrators can:

- Create announcements and notifications
- Configure notification templates
- Manage campaigns and content
- Review notification activity

## 13. System Configuration

The system configuration area contains operational settings such as:

- Platform and localization settings
- Fleet and vehicle categories
- Pricing and tariffs
- API keys and webhooks
- Security settings
- Performance settings
- Audit history

Only authorized administrators should change system configuration. Sensitive keys should remain in the backend environment and must never be committed to source control.

---

# Development Overview

## Project Structure

```text
Intercity_and_interacity_ride_sharing/
├── backend/
│   ├── src/
│   │   ├── config/             # Database, logger, Swagger
│   │   ├── controllers/        # HTTP request handlers
│   │   ├── middleware/         # Authentication, validation, security
│   │   ├── models/             # Mongoose schemas
│   │   ├── routes/             # REST API route definitions
│   │   ├── services/           # Pricing, matching, routing, payments
│   │   ├── sockets/            # Socket.io real-time events
│   │   └── server.js           # Express entry point
│   └── tests/                   # Jest and integration tests
├── web-app/
│   ├── public/                  # PWA files and service worker
│   └── src/
│       ├── components/          # Shared UI components
│       ├── context/             # Authentication, language, theme
│       ├── pages/               # Passenger, driver, admin pages
│       ├── services/            # API and offline services
│       ├── styles/              # Shared styles
│       └── utils/               # Reusable frontend helpers
└── README.md
```

## Technologies Used

### Frontend

- React 18
- React Router
- JavaScript (ES modules)
- HTML5 and CSS3
- Axios
- Socket.io Client
- React Leaflet and Leaflet
- React Icons
- React Toastify
- Create React App / react-scripts
- Progressive Web App (PWA), service worker, and offline support
- jsPDF and QR-code support

### Backend

- Node.js 20
- Express.js
- JavaScript (CommonJS)
- Mongoose and MongoDB
- Socket.io
- JWT authentication
- bcrypt password hashing
- Express validation and security middleware
- Helmet, CORS, rate limiting, and request sanitization
- Winston logging
- Swagger/OpenAPI documentation
- Axios for external payment and routing integrations

### Database and External Services

- MongoDB Atlas in production
- MongoDB Memory Server for local development/tests
- Chapa payment checkout and verification
- Telebirr payment integration
- Cloudinary for media uploads
- Email delivery through Brevo or configured SMTP-compatible services
- OpenStreetMap/Nominatim and OSRM routing
- Render deployment
- Vercel deployment

## Programming Languages

- **JavaScript** is the primary language for both frontend and backend.
- **HTML5** is used through React JSX.
- **CSS3** is used for responsive layouts and themes.
- **JSON** is used for configuration, API payloads, and environment examples.
- **MongoDB query language** is used through Mongoose.

## Architecture

DIRS uses a **client-server architecture** with a unified React SPA and a REST/WebSocket backend.

```text
Passenger / Driver / Admin browser
                 |
                 | HTTPS REST + Socket.io
                 v
         Express.js backend
                 |
      +----------+----------+
      |                     |
      v                     v
 MongoDB Atlas        External services
 (users, rides,        (Chapa, Telebirr,
  payments, etc.)      email, maps, uploads)
```

### Frontend Architecture

- React Router selects passenger, driver, administrator, public, and authentication routes.
- `AuthContext` stores login state and manages Socket.io connections.
- Role-based route guards prevent a user from opening another role's dashboard.
- Lazy-loaded pages reduce the initial JavaScript bundle.
- API modules provide centralized REST requests.
- The PWA service worker caches application assets and supports offline behavior.
- Responsive CSS provides desktop, tablet, and mobile layouts.

### Backend Architecture

- `server.js` creates the Express application and HTTP server.
- Routes map API prefixes to controllers.
- Authentication middleware validates JWT access tokens.
- Controllers perform request-specific business logic.
- Mongoose models represent MongoDB collections.
- Services contain reusable logic such as fare calculation, ride matching, routing, payment settlement, notifications, and withdrawal reconciliation.
- Socket.io emits live ride, driver, chat, notification, and status events.
- The backend exposes Swagger documentation through the configured Swagger route.

### Main API Prefixes

- `/api/auth`
- `/api/users`
- `/api/vehicles`
- `/api/rides`
- `/api/payments`
- `/api/ratings`
- `/api/notifications`
- `/api/sos`
- `/api/safety`
- `/api/chat`
- `/api/support`
- `/api/admin`
- `/api/referrals`

## Core Data Models

Important models include:

- **User:** Role, authentication, verification, wallet, location, and preferences
- **Driver:** Driver verification, availability, service type, and earnings
- **Vehicle:** Vehicle details, category, capacity, and active status
- **RideRequest:** Passenger request, route, ride type, selected vehicle, and status
- **Trip:** Accepted and completed trip lifecycle
- **VehicleTrip:** Shared intercity trip, seats, passengers, and capacity
- **Payment:** Fare, fees, payment status, transaction reference, and driver earnings
- **Place:** In-city place and intercity destination records
- **Notification:** In-app notification and read status
- **SOSAlert:** Emergency alert, location, and response status
- **Rating:** Passenger rating and comments

## Local Development

### Requirements

- Node.js 20.x
- npm
- MongoDB local/Atlas, or `MONGODB_URI=memory`
- A modern browser

### 1. Clone and install

```powershell
git clone <repository-url>
cd Intercity_and_interacity_ride_sharing

cd backend
npm install

cd ../web-app
npm install
```

### 2. Configure the backend

Create `backend/.env`:

```env
PORT=5000
NODE_ENV=development
MONGODB_URI=memory

JWT_SECRET=replace_with_a_long_random_secret
JWT_REFRESH_SECRET=replace_with_another_long_random_secret

FRONTEND_URL=http://localhost:3000
BACKEND_URL=http://localhost:5000

BASE_FARE_INTRA_CITY=50
PER_KM_RATE_INTRA_CITY=15
BASE_FARE_INTER_CITY=150
PER_KM_RATE_INTER_CITY=20
PLATFORM_COMMISSION=15

CHAPA_SECRET_KEY=
CHAPA_WEBHOOK_SECRET=
CHAPA_APPROVAL_SECRET=
```

Use `MONGODB_URI=memory` only for development or tests. The in-memory database is seeded with example passenger, driver, and administrator accounts.

Do not commit real credentials or secret keys.

### 3. Start the backend

```powershell
cd backend
npm run dev
```

The API runs at:

```text
http://localhost:5000/api
```

### 4. Start the frontend

```powershell
cd web-app
npm start
```

The frontend runs at:

```text
http://localhost:3000
```

The frontend API URL can be set with `REACT_APP_API_URL`. If it is not set, the application uses the configured production backend URL.

### 5. Development accounts

When using the in-memory database, the database setup creates these example accounts. These accounts are for local testing only.

| Role | Phone number | Password |
|---|---|---|
| Administrator | `+251933333333` | `password123` |
| Passenger | `+251911111111` | `password123` |
| Driver (in-city/both) | `+251922222222` | `password123` |
| Driver (intercity) | `+251988888888` | `password123` |

The administrator account is not created through the public registration page. The development admin account is only seeded when `MONGODB_URI=memory`.

## Environment Variables

### Required Backend Variables

| Variable | Purpose |
|---|---|
| `MONGODB_URI` | MongoDB Atlas URI or `memory` for local development |
| `JWT_SECRET` | Signs access tokens |
| `JWT_REFRESH_SECRET` | Signs refresh tokens |
| `FRONTEND_URL` | Main frontend origin used for redirects/CORS |
| `BACKEND_URL` | Backend origin used in payment callbacks |
| `NODE_ENV` | `development`, `test`, or `production` |

### Optional or Integration Variables

| Variable | Purpose |
|---|---|
| `CHAPA_SECRET_KEY` | Chapa test/live secret key |
| `CHAPA_WEBHOOK_SECRET` | Verifies Chapa payment webhooks |
| `CHAPA_APPROVAL_SECRET` | Verifies Chapa transfer approval callbacks |
| `BREVO_API_KEY` | Email delivery API key |
| `EMAIL_FROM` | Sender address for email |
| `CLOUDINARY_CLOUD_NAME` | Cloudinary cloud name |
| `CLOUDINARY_API_KEY` | Cloudinary API key |
| `CLOUDINARY_API_SECRET` | Cloudinary API secret |
| `OSRM_URL` | Custom OSRM routing server |
| `KEEP_ALIVE_ENABLED` | Enables scheduled backend keep-alive requests |
| `KEEP_ALIVE_URLS` | Additional URLs to keep alive |
| `ALLOW_SIMULATED_PAYMENTS` | Enables local/test simulated payments only |

The backend also supports pricing variables such as `BASE_FARE_INTRA_CITY`, `PER_KM_RATE_INTRA_CITY`, `BASE_FARE_INTER_CITY`, `PER_KM_RATE_INTER_CITY`, `PLATFORM_COMMISSION`, `CHAPA_TAX_RATE`, `CHAPA_FEE_PERCENT`, and `CHAPA_FEE_FIXED_ETB`.

## Testing

### Frontend Tests

```powershell
cd web-app
npm test -- --watchAll=false
```

### Frontend Production Build

```powershell
cd web-app
npm run build
```

### Backend Tests

```powershell
cd backend
npm test
```

The backend test suite uses Jest, Supertest, and MongoDB Memory Server where needed.

## Security Notes

- Never commit `.env`, API keys, database credentials, or secret tokens.
- Use different Chapa test and live keys.
- Use a long random JWT secret.
- Restrict production CORS origins.
- Review driver documents before approval.
- Verify Chapa transactions server-side before crediting a driver.
- Use HTTPS in production.
- Monitor backend logs and payment settlement events.
- Rotate credentials immediately if a secret is exposed.

## Deployment

### Frontend

The frontend is built from `web-app` and deployed on Vercel.

```powershell
cd web-app
npm run build
```

The Vercel configuration rewrites SPA routes to `index.html`. The service worker is served with no-cache headers.

### Backend

The backend is deployed on Render. Set all required environment variables in Render, then deploy the `backend` directory or repository according to the Render service settings.

After changing backend environment variables, redeploy the service.

## Troubleshooting

### "No drivers available"

Check:

- The driver is online
- The driver's location was updated
- The driver is approved
- The driver is available and not on another trip
- The driver service type supports the ride
- The requested vehicle type is supported
- For intercity rides, the intended destination matches

### Driver cannot go online

Check that the driver is approved and that the required documents and vehicle details are complete.

### OTP email is not received

Check the email address, backend email configuration, spam folder, and backend logs. In development, the registration UI may display a development OTP or preview link.

### Chapa payment remains pending

The passenger must complete the Chapa checkout. The backend then verifies the transaction and settles the payment. Check `CHAPA_SECRET_KEY`, `BACKEND_URL`, `FRONTEND_URL`, callback URLs, and Render logs.

### Page displays stale assets

Reload the page, clear the application cache, and update/unregister the service worker if necessary. The application also has chunk-load recovery that clears stale static caches and reloads the app.

## License

This project is intended for educational and operational demonstration. Apply the organization's legal, data protection, and payment compliance requirements before production use.
