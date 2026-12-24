require('dotenv').config();
const nodemailer = require('nodemailer');


const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');


const app = express();

// Middleware
app.use(express.json());



app.use(cors({
    origin: '*',
    methods: ['GET', 'POST', 'PUT','PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization']
}));
// MongoDB Connection
require('dotenv').config();

const MONGO_URI = process.env.MONGO_URI || process.env.MONGODB_URI || process.env.DATABASE_URL;

if (!MONGO_URI) {
  console.error('Missing MONGO_URI environment variable.');
  process.exit(1);
}

mongoose.connect(MONGO_URI)
  .then(() => console.log('MongoDB connected'))
  .catch((err) => {
    console.error('MongoDB connection error:', err);
    process.exit(1);
  });
async function handleLogin(req, res) {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.', message: 'Email and password are required.' });
    }

    // 1. Find user by normalized email
    const user = await User.findOne({ email: email.toLowerCase().trim() });
    if (!user) {
      return res.status(404).json({ error: 'User not found', message: 'User not found' });
    }

    if (!user.isActive || user.status === 'Deactivated') {
      return res.status(403).json({ error: 'Account is deactivated.', message: 'Account is deactivated.' });
    }

    // 2. Verify password against bcrypt hash
    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(400).json({ error: 'Invalid credentials', message: 'Invalid credentials' });
    }

    // 3. Load & check tenant status (super_admin accounts may not have a tenantId)
    let tenant = null;
    if (user.tenantId) {
      tenant = await Tenant.findById(user.tenantId).lean();
      if (!tenant || tenant.subscriptionStatus === 'suspended') {
        return res.status(403).json({
          error: 'Company workspace is suspended. Contact Lade support.',
          message: 'Company workspace is suspended.'
        });
      }
    }

    // 4. Sign JWT token
    const token = jwt.sign(
      { userId: user._id, tenantId: user.tenantId || null, role: user.role },
      JWT_SECRET,
      { expiresIn: '24h' }
    );

    // 5. Log activity if your logActivity helper is defined
    if (typeof logActivity === 'function') {
      await logActivity('LOGIN', 'Authentication', user.email, {
        tenantId: user.tenantId || null,
        email: user.email,
        role: user.role,
        station: user.station
      });
    }

    // 6. Return token, user, and tenant (excluding password)
    const { password: _, ...userData } = user._doc;
    res.json({
      ...userData,
      token,
      user: userData,
      tenant: tenant || {
        companyName: 'Lade Platform Control',
        waybillPrefix: 'SYS',
        slug: 'super-admin',
        subscriptionStatus: 'active',
        plan: { tier: 'enterprise', maxStations: 99 }
      }
    });
  } catch (err) {
    console.error('CRITICAL LOGIN ERROR:', err);
    res.status(500).json({ error: err.message });
  }
}


app.post('/login', handleLogin);
app.post('/api/auth/login', handleLogin);

const userSchema = new mongoose.Schema({
  tenantId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Tenant',
    index: true
  },
  full_name: {
    type: String,
    required: true,
    trim: true
  },
  email: {
    type: String,
    required: true,
    unique: true,
    lowercase: true,
    trim: true
  },
  phone: {
    type: String,
    trim: true
  },
  password: {
    type: String,
    required: true
  },
  role: {
    type: String,
    enum: ['super_admin', 'tenant_admin', 'admin', 'manager', 'standard', 'finance'],
    default: 'standard'
  },
  station: {
    type: String,
    required: true,
    trim: true
  },
  isActive: {
    type: Boolean,
    default: true
  },
  status: {
    type: String,
    enum: ['Active', 'Deactivated'],
    default: 'Active'
  },
  recorded_by: {
    type: String,
    default: 'System'
  },
  createdAt: {
    type: Date,
    default: Date.now
  }
});

const User = mongoose.models.User || mongoose.model('User', userSchema);

const parcelSchema = new mongoose.Schema({
  tenantId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Tenant',
    required: true,
    index: true
  },
  sender_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer' },
  receiver_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer' },
  tracking_number: { type: String, required: true, trim: true },
  client_id: { type: String, trim: true },
  sender_name: { type: String, trim: true },
  sender_phone: { type: String, trim: true },
  receiver_name: { type: String, trim: true },
  receiver_phone: { type: String, trim: true },
  origin: { type: String, trim: true },
  destination: { type: String, trim: true },

  items: [{
    description: { type: String, trim: true },
    quantity: { type: Number, default: 1 },
    weight: { type: Number, default: 0 },
    rate: { type: Number, default: 0 },
    subtotal: { type: Number, default: 0 }
  }],

  total_amount: { type: Number, default: 0 },
  amount_paid: { type: Number, default: 0 },
  balance: { type: Number, default: 0 },
  payment_status: { type: String, enum: ['Unpaid', 'Paid', 'Partial'], default: 'Unpaid' },
  payment_method: { type: String, default: 'Cash' },

  // --- TRACKING STATUS ---
  status: {
    type: String,
    enum: ['At Dispatch', 'In Transit', 'Ready for Pickup', 'Delivered', 'Partially received'],
    default: 'At Dispatch'
  },

  // 1. SIMPLE TRACKING
  last_updated_at: { type: Date, default: Date.now },
  last_station: { type: String, trim: true },

  // 2. DETAILED TRACKING
  status_history: [{
    status: String,
    station: String,
    updated_by: String,
    timestamp: { type: Date, default: Date.now }
  }],

  recorded_by: { type: String, default: 'System' },
  created_at: { type: Date, default: Date.now }
});

// Unique tracking numbers per courier tenant (not globally across tenants)
parcelSchema.index({ tenantId: 1, tracking_number: 1 }, { unique: true });

const Parcel = mongoose.models.Parcel || mongoose.model('Parcel', parcelSchema);

const customerSchema = new mongoose.Schema({
  tenantId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Tenant',
    required: true,
    index: true
  },
  full_name: { type: String, required: true, trim: true },
  phone: { type: String, required: true, trim: true },
  id_number: { type: String, trim: true },
  station: { type: String, required: true, trim: true },
  recorded_by: { type: String, default: 'System' },
  created_at: { type: Date, default: Date.now }
});

// Prevent duplicate phone numbers within the same courier tenant (not globally)
customerSchema.index({ tenantId: 1, phone: 1 }, { unique: true });

const Customer = mongoose.models.Customer || mongoose.model('Customer', customerSchema);



const auditLogSchema = new mongoose.Schema({
  tenantId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Tenant',
    index: true
  },
  action: {
    type: String,
    required: true
  },
  module: {
    type: String,
    required: true
  },
  performed_by: {
    type: String,
    required: true
  },
  details: {
    type: mongoose.Schema.Types.Mixed
  },
  timestamp: {
    type: Date,
    default: Date.now
  }
});

const AuditLog = mongoose.models.AuditLog || mongoose.model('AuditLog', auditLogSchema);


// ==========================================
// 1. SCHEMAS (Assuming User, Station, AuditLog are already defined above)
// ==========================================
const tenantSchema = new mongoose.Schema({
  companyName: { type: String, required: true, trim: true },
  slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
  waybillPrefix: { type: String, required: true, unique: true, uppercase: true, maxlength: 4 },
  uraTin: { type: String, match: /^\d{10}$/, sparse: true },
  ursbBrn: { type: String, trim: true },
  primaryPhone: { type: String, required: true },
  primaryEmail: { type: String, required: true, lowercase: true },
  plan: {
    tier: { type: String, enum: ['starter', 'growth', 'enterprise'], default: 'starter' },
    maxStations: { type: Number, default: 2 },
    maxUsers: { type: Number, default: 5 },
    monthlyFeeUgx: { type: Number, default: 150000 }
  },
  subscriptionStatus: {
    type: String,
    enum: ['trial', 'active', 'past_due', 'suspended'],
    default: 'trial'
  },
  trialEndsAt: { type: Date },
  branding: {
    logoUrl: { type: String, default: '' },
    receiptFooter: { type: String, default: 'Goods carried at owner risk unless insured.' },
    currency: { type: String, default: 'UGX' }
  }
}, { timestamps: true });

const Tenant = mongoose.models.Tenant || mongoose.model('Tenant', tenantSchema);

// ==========================================
// 2. ONBOARDING HELPER (Atomic Provisioning)
// ==========================================
const PLAN_TIERS = {
  starter: { tier: 'starter', maxStations: 2, maxUsers: 5, monthlyFeeUgx: 150000 },
  growth: { tier: 'growth', maxStations: 6, maxUsers: 20, monthlyFeeUgx: 350000 },
  enterprise: { tier: 'enterprise', maxStations: 99, maxUsers: 100, monthlyFeeUgx: 750000 }
};

function makePrefix(name) {
  const clean = name.replace(/[^a-zA-Z]/g, '').toUpperCase();
  return (clean.slice(0, 3) || 'LDE').padEnd(3, 'X');
}



// ==========================================
// SCHEMAS (Place above onboardCourierClient in server.js)
// ==========================================
const stationSchema = new mongoose.Schema({
  tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', required: true, index: true },
  name: { type: String, required: true, trim: true },
  code: { type: String, required: true, uppercase: true, trim: true },
  phone: { type: String, trim: true },
  isHeadOffice: { type: Boolean, default: false },
  isActive: { type: Boolean, default: true }
}, { timestamps: true });

stationSchema.index({ tenantId: 1, code: 1 }, { unique: true });

const Station = mongoose.models.Station || mongoose.model('Station', stationSchema);


const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-change-in-production';

async function requireAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

    if (!token) {
      return res.status(401).json({ error: 'Authentication token required.' });
    }

    const decoded = jwt.verify(token, JWT_SECRET);
    const user = await User.findById(decoded.userId).lean();

    if (!user || user.isActive === false) {
      return res.status(401).json({ error: 'User account is inactive or not found.' });
    }

    req.user = user;
    req.userId = user._id;
    req.tenantId = decoded.tenantId || user.tenantId || null;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired token.' });
  }
}

function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user || !allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Insufficient permissions for this action.' });
    }
    next();
  };
}


async function onboardCourierClient(data, source = 'self_service') {
  const session = await mongoose.startSession();
  session.startTransaction();

  try {
    const {
      companyName, uraTin, ursbBrn,
      adminName, adminEmail, adminPhone, password,
      initialStationName, initialStationCode,
      planTier = 'starter'
    } = data;

    if (!companyName || !adminName || !adminEmail || !adminPhone || !password) {
      throw new Error('Company name, admin name, email, phone, and password are required.');
    }

    const baseSlug = companyName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'courier';
    const slugTaken = await Tenant.findOne({ slug: baseSlug }).session(session);
    const slug = slugTaken ? `${baseSlug}-${Math.floor(100 + Math.random() * 900)}` : baseSlug;

    let waybillPrefix = makePrefix(companyName);
    const prefixTaken = await Tenant.findOne({ waybillPrefix }).session(session);
    if (prefixTaken) {
      waybillPrefix = `${waybillPrefix.slice(0, 2)}${Math.floor(1 + Math.random() * 9)}`;
    }

    const trialEndsAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);

    const [tenant] = await Tenant.create([{
      companyName,
      slug,
      waybillPrefix,
      uraTin: uraTin || undefined,
      ursbBrn,
      primaryPhone: adminPhone,
      primaryEmail: adminEmail,
      plan: PLAN_TIERS[planTier] || PLAN_TIERS.starter,
      subscriptionStatus: source === 'super_admin' ? 'active' : 'trial',
      trialEndsAt
    }], { session });

    const [mainStation] = await Station.create([{
      tenantId: tenant._id,
      name: initialStationName || 'Head Office Hub',
      code: (initialStationCode || 'HQ-01').toUpperCase(),
      isHeadOffice: true,
      isActive: true
    }], { session });

    const passwordHash = await bcrypt.hash(password, 12);
    const [adminUser] = await User.create([{
      tenantId: tenant._id,
      full_name: adminName,
      email: adminEmail,
      phone: adminPhone,
      password: passwordHash,
      role: 'admin',
      station: mainStation.name,
      isActive: true,
      status: 'Active',
      recorded_by: source
    }], { session });

    await AuditLog.create([{
      tenantId: tenant._id,
      action: 'TENANT_ONBOARDED',
      module: 'Onboarding',
      performed_by: adminEmail,
      details: {
        source,
        planTier,
        slug,
        waybillPrefix,
        initialStation: mainStation.name
      }
    }], { session });

    await session.commitTransaction();
    session.endSession();

    return { tenant, adminUser, mainStation };
  } catch (err) {
    await session.abortTransaction();
    session.endSession();
    throw err;
  }
}

// ==========================================
// 3. ONBOARDING ENDPOINTS
// ==========================================
app.post('/api/onboarding/register', async (req, res) => {
  try {
    const { tenant, adminUser, mainStation } = await onboardCourierClient(req.body, 'self_service');
    const token = jwt.sign(
      { userId: adminUser._id, tenantId: tenant._id, role: adminUser.role },
      process.env.JWT_SECRET,
      { expiresIn: '24h' }
    );

    res.status(201).json({
      message: 'Client workspace created.',
      token,
      tenant: {
        id: tenant._id,
        companyName: tenant.companyName,
        slug: tenant.slug,
        waybillPrefix: tenant.waybillPrefix,
        plan: tenant.plan,
        subscriptionStatus: tenant.subscriptionStatus
      },
      mainStation
    });
  } catch (err) {
    if (err.code === 11000) {
      const field = Object.keys(err.keyPattern || {})[0] || 'field';
      const messages = {
        email: 'This admin email is already registered. Please sign in or use a different email.',
        slug: 'This company workspace URL is already taken. Try a slightly different company name.',
        waybillPrefix: 'This waybill prefix is already in use. Please try again.'
      };
      return res.status(409).json({
        error: messages[field] || `Duplicate ${field} already exists.`,
        field
      });
    }
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/onboarding/admin-create', requireAuth, requireRole('super_admin'), async (req, res) => {
  try {
    const result = await onboardCourierClient(req.body, 'super_admin');
    res.status(201).json({ message: 'Client provisioned and activated.', ...result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ==========================================
// SUPER-ADMIN PLATFORM MANAGEMENT ROUTES
// ==========================================

// Serve the Super-Admin page
app.get('/super-admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'admin.html'));
});
// READ single tenant record
app.get('/api/super-admin/tenants', requireAuth, requireRole('super_admin'), async (req, res) => {
  try {
    const [tenants, stationCounts, userCounts] = await Promise.all([
      Tenant.find().sort({ createdAt: -1 }).lean(),
      Station.aggregate([
        { $match: { tenantId: { $ne: null } } },
        { $group: { _id: '$tenantId', count: { $sum: 1 } } }
      ]),
      User.aggregate([
        { $match: { tenantId: { $ne: null } } },
        { $group: { _id: '$tenantId', count: { $sum: 1 } } }
      ])
    ]);

    const stationMap = new Map(stationCounts.map(item => [String(item._id), item.count]));
    const userMap = new Map(userCounts.map(item => [String(item._id), item.count]));

    const enriched = tenants.map(t => ({
      ...t,
      stationCount: stationMap.get(String(t._id)) || 0,
      userCount: userMap.get(String(t._id)) || 0
    }));

    res.json(enriched);
  } catch (err) {
    console.error('GET /api/super-admin/tenants error:', err);
    res.status(500).json({ error: err.message });
  }
});

// UPDATE tenant details, plan tier, and subscription status
app.patch('/api/super-admin/tenants/:id', requireAuth, requireRole('super_admin'), async (req, res) => {
  try {
    const {
      companyName,
      primaryPhone,
      primaryEmail,
      uraTin,
      subscriptionStatus,
      planTier,
      reason
    } = req.body;

    if (!reason || !reason.trim()) {
      return res.status(400).json({ error: 'An audit reason is required for updates.' });
    }

    const tenant = await Tenant.findById(req.params.id);
    if (!tenant) return res.status(404).json({ error: 'Tenant not found.' });

    const before = {
      companyName: tenant.companyName,
      subscriptionStatus: tenant.subscriptionStatus,
      planTier: tenant.plan?.tier
    };

    if (companyName && companyName.trim()) tenant.companyName = companyName.trim();
    if (primaryPhone && primaryPhone.trim()) tenant.primaryPhone = primaryPhone.trim();
    if (primaryEmail && primaryEmail.trim()) tenant.primaryEmail = primaryEmail.trim().toLowerCase();
    if (uraTin !== undefined) tenant.uraTin = uraTin.trim() || undefined;
    if (subscriptionStatus) tenant.subscriptionStatus = subscriptionStatus;
    if (planTier && PLAN_TIERS[planTier]) tenant.plan = PLAN_TIERS[planTier];

    await tenant.save();

    if (typeof logActivity === 'function') {
      await logActivity('TENANT_UPDATED', 'PlatformAdmin', req.user.email, {
        tenantId: tenant._id,
        reason: reason.trim(),
        before,
        after: {
          companyName: tenant.companyName,
          subscriptionStatus: tenant.subscriptionStatus,
          planTier: tenant.plan?.tier
        }
      });
    }

    res.json({ message: 'Tenant record updated.', tenant });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ error: 'Duplicate company slug or prefix.' });
    }
    res.status(400).json({ error: err.message });
  }
});

// DELETE tenant record (removes tenant and its stations/users—use with care)
app.delete('/api/super-admin/tenants/:id', requireAuth, requireRole('super_admin'), async (req, res) => {
  try {
    const tenant = await Tenant.findById(req.params.id);
    if (!tenant) return res.status(404).json({ error: 'Tenant not found.' });

    await Promise.all([
      Station.deleteMany({ tenantId: tenant._id }),
      User.deleteMany({ tenantId: tenant._id }),
      Tenant.findByIdAndDelete(tenant._id)
    ]);

    if (typeof logActivity === 'function') {
      await logActivity('TENANT_DELETED', 'PlatformAdmin', req.user.email, {
        deletedTenantId: tenant._id,
        companyName: tenant.companyName
      });
    }

    res.json({ message: `Deleted client "${tenant.companyName}".` });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
// 1. List all tenants with station & user usage counts


// 2. Update a tenant's subscription status or plan tier (with audit reason)
app.patch('/api/super-admin/tenants/:id', requireAuth, requireRole('super_admin'), async (req, res) => {
  try {
    const { subscriptionStatus, planTier, reason } = req.body;
    if (!reason || !reason.trim()) {
      return res.status(400).json({ error: 'An audit reason is required for account changes.' });
    }

    const tenant = await Tenant.findById(req.params.id);
    if (!tenant) {
      return res.status(404).json({ error: 'Tenant not found.' });
    }

    const previousState = {
      subscriptionStatus: tenant.subscriptionStatus,
      planTier: tenant.plan?.tier
    };

    if (subscriptionStatus) {
      tenant.subscriptionStatus = subscriptionStatus;
    }

    if (planTier && PLAN_TIERS[planTier]) {
      tenant.plan = PLAN_TIERS[planTier];
    }

    await tenant.save();

    await AuditLog.create({
      tenantId: tenant._id,
      action: 'SUPER_ADMIN_TENANT_UPDATE',
      module: 'PlatformAdmin',
      performed_by: req.user.email,
      details: {
        reason: reason.trim(),
        previousState,
        newState: {
          subscriptionStatus: tenant.subscriptionStatus,
          planTier: tenant.plan?.tier
        }
      }
    });

    res.json({ message: 'Tenant updated successfully.', tenant });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});


                


// Schema Definition

const BookingSchema = new mongoose.Schema({
  tenantId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Tenant',
    required: true,
    index: true
  },
  fullName: { type: String, required: true, trim: true },
  phone: { type: String, required: true, trim: true },
  idNumber: { type: String, trim: true },
  origin: {
    type: String,
    required: true,
    trim: true
  },
  destination: {
    type: String,
    required: true,
    trim: true
  },
  departureTime: {
    type: String,
    required: true,
    trim: true
  },
  amountPaid: { type: Number, required: true, default: 0 },
  paymentMethod: {
    type: String,
    enum: ['cash', 'Cash', 'Airtel Pay', 'MTN Momo', 'Bank'],
    default: 'cash'
  },
  recorded_by: { type: String, default: 'System' },
  status: {
    type: String,
    enum: ['Booked', 'Travelled', 'Cancelled', 'No Show'],
    default: 'Booked'
  }
}, { timestamps: true });

BookingSchema.index({ tenantId: 1, createdAt: -1 });

const Booking = mongoose.models.Booking || mongoose.model('Booking', BookingSchema);

const logActivity = async (action, module, performedBy, details = {}) => {
    try {
        const log = new AuditLog({
            action,
            module,
            performed_by: performedBy || 'System/Unknown',
            details
        });

        await log.save();
        console.log("Audit log saved:", action);
    } catch (err) {
        console.error("Audit Log Error:", err);
    }
};

function buildBookingFilter(req, extra = {}) {
  const filter = { ...extra };
  if (req.user.role === 'super_admin') {
    if (req.query.tenantId && mongoose.Types.ObjectId.isValid(req.query.tenantId)) {
      filter.tenantId = req.query.tenantId;
    }
  } else {
    filter.tenantId = req.tenantId;
  }
  return filter;
}

// 1. GET: Today's bookings (Tenant-Scoped)
app.get('/api/bookings/today', requireAuth, async (req, res) => {
  try {
    const start = new Date();
    start.setHours(0, 0, 0, 0);

    const end = new Date();
    end.setHours(23, 59, 59, 999);

    const query = buildBookingFilter(req, {
      createdAt: { $gte: start, $lte: end }
    });

    const bookings = await Booking.find(query).sort({ createdAt: -1 });
    res.json(bookings);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 2. POST: Create booking (Tenant-Scoped)
app.post('/api/bookings', requireAuth, async (req, res) => {
  try {
    const tenantId = req.tenantId || req.body.tenantId;
    if (!tenantId) {
      return res.status(403).json({ error: 'Tenant context is required to create a booking.' });
    }

    const bookingData = {
      ...req.body,
      tenantId,
      recorded_by: req.user.email || req.user.full_name || 'System'
    };
    delete bookingData._id;

    const newBooking = new Booking(bookingData);
    await newBooking.save();

    if (typeof logActivity === 'function') {
      await logActivity(
        'CREATE_BOOKING',
        'Bookings',
        req.user.email || 'System',
        {
          tenantId,
          bookingId: newBooking._id,
          origin: newBooking.origin,
          destination: newBooking.destination,
          amountPaid: newBooking.amountPaid
        }
      );
    }

    res.status(201).json(newBooking);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// 3. GET: All bookings (Tenant-Scoped)
app.get('/api/bookings', requireAuth, async (req, res) => {
  try {
    const query = buildBookingFilter(req);
    const bookings = await Booking.find(query).sort({ createdAt: -1 });
    res.json(bookings);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 4. GET: Single booking by ID (Tenant-Scoped)
app.get('/api/bookings/:id', requireAuth, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid booking ID format.' });
    }

    const query = buildBookingFilter(req, { _id: req.params.id });
    const booking = await Booking.findOne(query);
    if (!booking) {
      return res.status(404).json({ message: 'Not found' });
    }

    res.json(booking);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// 5. PUT: Update booking (Tenant-Scoped)
app.put('/api/bookings/:id', requireAuth, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid booking ID format.' });
    }

    const updateData = { ...req.body };
    delete updateData._id;
    delete updateData.tenantId;
    updateData.recorded_by = req.user.email || req.user.full_name || 'System';

    const query = buildBookingFilter(req, { _id: req.params.id });
    const updated = await Booking.findOneAndUpdate(
      query,
      { $set: updateData },
      { new: true, runValidators: true }
    );

    if (!updated) {
      return res.status(404).json({ message: 'Booking not found' });
    }

    if (typeof logActivity === 'function') {
      await logActivity(
        'UPDATE_BOOKING',
        'Bookings',
        req.user.email || 'System',
        {
          tenantId: updated.tenantId,
          bookingId: updated._id,
          updatedFields: updateData
        }
      );
    }

    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// 6. DELETE: Delete booking (Tenant-Scoped)
app.delete('/api/bookings/:id', requireAuth, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid booking ID format.' });
    }

    const query = buildBookingFilter(req, { _id: req.params.id });
    const booking = await Booking.findOneAndDelete(query);

    if (!booking) {
      return res.status(404).json({ message: 'Booking not found' });
    }

    if (typeof logActivity === 'function') {
      await logActivity(
        'DELETE_BOOKING',
        'Bookings',
        req.user.email || 'System',
        {
          tenantId: booking.tenantId,
          bookingId: booking._id,
          origin: booking.origin,
          destination: booking.destination,
          amountPaid: booking.amountPaid
        }
      );
    }

    res.json({ message: 'Deleted successfully' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});



// 1. ADD ITEM TO EXISTING WAYBILL (Tenant-Scoped)
app.post('/api/parcels/:id/add-item', requireAuth, async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    return res.status(400).json({ error: 'Invalid ID format.' });
  }

  try {
    const query = { _id: req.params.id };
    if (req.user.role !== 'super_admin') query.tenantId = req.tenantId;

    const parcel = await Parcel.findOne(query);
    if (!parcel) return res.status(404).json({ error: 'Waybill not found.' });

    const { description, quantity, rate, subtotal } = req.body;
    const qty = Number(quantity) || 1;
    const unitRate = Number(rate) || 0;
    const itemSubtotal = subtotal !== undefined ? Number(subtotal) : qty * unitRate;

    if (!description || !description.trim()) {
      return res.status(400).json({ error: 'Item description is required.' });
    }
    if (isNaN(itemSubtotal) || itemSubtotal < 0) {
      return res.status(400).json({ error: 'Invalid item subtotal.' });
    }

    const newItem = {
      description: description.trim(),
      quantity: qty,
      rate: unitRate,
      subtotal: itemSubtotal
    };

    parcel.items.push(newItem);
    parcel.total_amount = Number(parcel.total_amount || 0) + itemSubtotal;
    parcel.balance = parcel.total_amount - Number(parcel.amount_paid || 0);

    if (parcel.amount_paid <= 0) parcel.payment_status = 'Unpaid';
    else if (parcel.amount_paid < parcel.total_amount) parcel.payment_status = 'Partial';
    else parcel.payment_status = 'Paid';

    await parcel.save();

    if (typeof logActivity === 'function') {
      await logActivity(
        'ADD_ITEM_TO_WAYBILL',
        'Parcels',
        req.user?.email || req.body.recorded_by || 'System',
        {
          tenantId: parcel.tenantId,
          parcelId: parcel._id,
          itemAdded: newItem,
          newTotal: parcel.total_amount,
          newBalance: parcel.balance
        }
      );
    }

    res.json(parcel);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 2. ADD PAYMENT TO EXISTING WAYBILL (Tenant-Scoped)
app.post('/api/parcels/:id/add-payment', requireAuth, async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    return res.status(400).json({ error: 'Invalid ID format.' });
  }

  try {
    const query = { _id: req.params.id };
    if (req.user.role !== 'super_admin') query.tenantId = req.tenantId;

    const parcel = await Parcel.findOne(query);
    if (!parcel) return res.status(404).json({ error: 'Waybill not found.' });

    const paymentAdded = Number(req.body.amount_paid);
    const { payment_method } = req.body;

    if (isNaN(paymentAdded) || paymentAdded <= 0) {
      return res.status(400).json({ error: 'Payment amount must be greater than zero.' });
    }
    if (!payment_method || !payment_method.trim()) {
      return res.status(400).json({ error: 'Payment method is required.' });
    }

    const oldPaid = Number(parcel.amount_paid || 0);
    parcel.amount_paid = oldPaid + paymentAdded;
    parcel.payment_method = payment_method.trim();
    parcel.balance = Number(parcel.total_amount || 0) - parcel.amount_paid;

    if (parcel.amount_paid >= parcel.total_amount) {
      parcel.payment_status = 'Paid';
    } else if (parcel.amount_paid > 0) {
      parcel.payment_status = 'Partial';
    } else {
      parcel.payment_status = 'Unpaid';
    }

    await parcel.save();

    if (typeof logActivity === 'function') {
      await logActivity(
        'ADD_PAYMENT',
        'Parcels',
        req.user?.email || req.body.recorded_by || 'System',
        {
          tenantId: parcel.tenantId,
          parcelId: parcel._id,
          previousAmountPaid: oldPaid,
          paymentAdded,
          newAmountPaid: parcel.amount_paid,
          paymentMethod: parcel.payment_method,
          newBalance: parcel.balance,
          paymentStatus: parcel.payment_status
        }
      );
    }

    res.json(parcel);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 3. GET SINGLE PARCEL BY ID (Tenant-Scoped)
app.get('/api/parcels/:id', requireAuth, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid ID format.' });
    }

    const query = { _id: req.params.id };
    if (req.user.role !== 'super_admin') query.tenantId = req.tenantId;

    const parcel = await Parcel.findOne(query);
    if (!parcel) return res.status(404).json({ error: 'Waybill not found.' });

    res.json(parcel);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 1. POST: Auto-save / upsert customer (Tenant-Scoped)
app.post('/api/customers', requireAuth, async (req, res) => {
  try {
    const tenantId = req.tenantId || req.body.tenantId;
    if (!tenantId) {
      return res.status(403).json({ error: 'Tenant context is required.' });
    }

    const { full_name, phone, id_number, station } = req.body;
    if (!full_name || !phone || !station) {
      return res.status(400).json({ error: 'full_name, phone, and station are required.' });
    }

    const normalizedPhone = String(phone).trim();
    const filter = { tenantId, phone: normalizedPhone };

    const existingCustomer = await Customer.findOne(filter);

    const updateFields = {
      tenantId,
      full_name: String(full_name).trim(),
      phone: normalizedPhone,
      station: String(station).trim(),
      recorded_by: req.user.email || req.user.full_name || 'System'
    };
    if (id_number !== undefined) {
      updateFields.id_number = String(id_number).trim();
    }

    const customer = await Customer.findOneAndUpdate(
      filter,
      { $set: updateFields },
      { upsert: true, new: true, runValidators: true }
    );

    const actionType = existingCustomer ? 'UPDATE_CUSTOMER' : 'CREATE_CUSTOMER';

    if (typeof logActivity === 'function') {
      await logActivity(
        actionType,
        'Customers',
        req.user.email || 'System',
        {
          tenantId,
          customerId: customer._id,
          phone: customer.phone,
          station: customer.station,
          previousData: existingCustomer
            ? {
                full_name: existingCustomer.full_name,
                station: existingCustomer.station
              }
            : null
        }
      );
    }

    res.json(customer);
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ error: 'Customer with this phone already exists for this company.' });
    }
    res.status(500).json({ error: err.message });
  }
});

// 2. GET: Fetch all customers for current tenant (for search datalists)
app.get('/api/customers', requireAuth, async (req, res) => {
  try {
    const query = req.user.role === 'super_admin' && req.query.tenantId
      ? { tenantId: req.query.tenantId }
      : req.user.role === 'super_admin'
        ? {}
        : { tenantId: req.tenantId };

    const customers = await Customer.find(query).sort({ full_name: 1 });
    res.json(customers);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 3. DELETE: Remove a customer by ID (Tenant-Scoped)
app.delete('/api/customers/:id', requireAuth, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid customer ID format.' });
    }

    const query = { _id: req.params.id };
    if (req.user.role !== 'super_admin') query.tenantId = req.tenantId;

    const customer = await Customer.findOneAndDelete(query);
    if (!customer) {
      return res.status(404).json({ error: 'Customer not found.' });
    }

    if (typeof logActivity === 'function') {
      await logActivity(
        'DELETE_CUSTOMER',
        'Customers',
        req.user.email || 'System',
        {
          tenantId: customer.tenantId,
          customerId: customer._id,
          full_name: customer.full_name,
          phone: customer.phone,
          station: customer.station
        }
      );
    }

    res.json({ message: 'Customer deleted successfully.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 4. PUT: Update customer details (Tenant-Scoped)
app.put('/api/customers/:id', requireAuth, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid customer ID format.' });
    }

    const query = { _id: req.params.id };
    if (req.user.role !== 'super_admin') query.tenantId = req.tenantId;

    const oldCustomer = await Customer.findOne(query);
    if (!oldCustomer) {
      return res.status(404).json({ error: 'Customer not found.' });
    }

    const updateData = { ...req.body };
    delete updateData._id;
    delete updateData.tenantId;
    if (updateData.phone) updateData.phone = String(updateData.phone).trim();
    updateData.recorded_by = req.user.email || req.user.full_name || 'System';

    const updatedCustomer = await Customer.findOneAndUpdate(
      query,
      { $set: updateData },
      { new: true, runValidators: true }
    );

    if (typeof logActivity === 'function') {
      await logActivity(
        'UPDATE_CUSTOMER',
        'Customers',
        req.user.email || 'System',
        {
          tenantId: oldCustomer.tenantId,
          customerId: updatedCustomer._id,
          changes: {
            full_name: { old: oldCustomer.full_name, new: updatedCustomer.full_name },
            phone: { old: oldCustomer.phone, new: updatedCustomer.phone },
            station: { old: oldCustomer.station, new: updatedCustomer.station }
          }
        }
      );
    }

    res.json(updatedCustomer);
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ error: 'Another customer already uses that phone number.' });
    }
    res.status(400).json({ error: err.message });
  }
});

// 5. GET: Fetch a single customer by ID (Tenant-Scoped)
app.get('/api/customers/:id', requireAuth, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid customer ID format.' });
    }

    const query = { _id: req.params.id };
    if (req.user.role !== 'super_admin') query.tenantId = req.tenantId;

    const customer = await Customer.findOne(query);
    if (!customer) {
      return res.status(404).json({ error: 'Customer not found.' });
    }

    res.json(customer);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});


// 1. PATCH: Update parcel status (Tenant-Scoped)
app.patch('/api/parcels/:id/status', requireAuth, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid parcel ID format.' });
    }

    const { status } = req.body;
    const allowedStatuses = [
      'At Dispatch',
      'In Transit',
      'Ready for Pickup',
      'Delivered'
    ];

    if (!allowedStatuses.includes(status)) {
      return res.status(400).json({ error: 'Invalid status.' });
    }

    const query = { _id: req.params.id };
    if (req.user.role !== 'super_admin') query.tenantId = req.tenantId;

    const parcel = await Parcel.findOne(query);
    if (!parcel) {
      return res.status(404).json({ error: 'Parcel not found.' });
    }

    const oldStatus = parcel.status;
    parcel.status = status;

    if (Array.isArray(parcel.status_history)) {
      parcel.status_history.push({
        status,
        station: req.body.station || req.user.station || 'Unknown',
        updated_by: req.user.email || req.user.full_name || 'System',
        timestamp: new Date()
      });
    }

    await parcel.save();

    if (typeof logActivity === 'function') {
      await logActivity(
        'UPDATE_PARCEL_STATUS',
        'Parcels',
        req.user.email || 'System',
        {
          tenantId: parcel.tenantId,
          parcelId: parcel._id,
          trackingNumber: parcel.tracking_number,
          from: oldStatus,
          to: status
        }
      );
    }

    res.json(parcel);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 2. GET: Fetch all parcels for the current tenant
app.get('/api/parcels', requireAuth, async (req, res) => {
  try {
    const query = req.user.role === 'super_admin' && req.query.tenantId
      ? { tenantId: req.query.tenantId }
      : req.user.role === 'super_admin'
        ? {}
        : { tenantId: req.tenantId };

    const parcels = await Parcel.find(query).sort({ created_at: -1, createdAt: -1 });
    res.json(parcels);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 3. POST: Create a new parcel with Tenant Prefix
app.post('/api/parcels', requireAuth, async (req, res) => {
  try {
    const tenantId = req.tenantId || req.body.tenantId;
    if (!tenantId) {
      return res.status(403).json({ error: 'Tenant context is required to create a waybill.' });
    }

    const tenant = await Tenant.findById(tenantId).lean();
    const prefix = tenant?.waybillPrefix || 'TRK';
    const trackingNum = `${prefix}-${Math.random().toString(36).substring(2, 9).toUpperCase()}`;

    const parcelData = {
      ...req.body,
      tenantId,
      tracking_number: trackingNum,
      recorded_by: req.user.email || req.user.full_name || 'System'
    };

    const newParcel = new Parcel(parcelData);
    await newParcel.save();

    if (typeof logActivity === 'function') {
      await logActivity(
        'CREATE_WAYBILL',
        'Parcels',
        req.user.email || 'System',
        {
          tenantId,
          parcelId: newParcel._id,
          trackingNumber: trackingNum,
          sender: newParcel.sender_name || null,
          receiver: newParcel.receiver_name || null,
          origin: newParcel.origin || null,
          destination: newParcel.destination || null,
          totalAmount: newParcel.total_amount || newParcel.financials?.total_amount || null
        }
      );
    }

    res.status(201).json(newParcel);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// 4. PUT: Update an existing parcel (Tenant-Scoped)
app.put('/api/parcels/:id', requireAuth, async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid parcel ID format.' });
    }

    const query = { _id: id };
    if (req.user.role !== 'super_admin') query.tenantId = req.tenantId;

    const currentParcel = await Parcel.findOne(query);
    if (!currentParcel) {
      return res.status(404).json({ error: 'Parcel not found.' });
    }

    // Prevent tampering with immutable identity fields
    const updateData = { ...req.body };
    delete updateData._id;
    delete updateData.tenantId;
    delete updateData.tracking_number;

    // Financial recalculation
    if (updateData['financials.amount_paid'] !== undefined) {
      const totalAmount = Number(
        updateData['financials.total_amount'] ?? currentParcel.financials?.total_amount ?? currentParcel.total_amount ?? 0
      );
      const paidAmount = Number(updateData['financials.amount_paid']);
      const balance = totalAmount - paidAmount;

      updateData['financials.balance'] = balance;
      if (balance <= 0) {
        updateData['financials.payment_status'] = 'Paid';
      } else if (paidAmount > 0) {
        updateData['financials.payment_status'] = 'Partial';
      } else {
        updateData['financials.payment_status'] = 'Unpaid';
      }
    }

    const updateObject = { $set: updateData };

    if (updateData.status && updateData.status !== currentParcel.status) {
      updateObject.$push = {
        status_history: {
          status: updateData.status,
          station: updateData.last_station || req.user.station || 'Unknown',
          updated_by: req.user.email || req.user.full_name || 'System',
          timestamp: new Date()
        }
      };
    }

    const updatedParcel = await Parcel.findOneAndUpdate(query, updateObject, {
      new: true,
      runValidators: true
    });

    if (typeof logActivity === 'function') {
      await logActivity(
        'UPDATE_PARCEL',
        'Parcels',
        req.user.email || 'System',
        {
          tenantId: currentParcel.tenantId,
          parcelId: updatedParcel._id,
          updatedFields: updateData
        }
      );
    }

    res.json(updatedParcel);
  } catch (err) {
    console.error('Parcel Update Error:', err);
    res.status(500).json({
      error: 'Failed to update parcel',
      details: err.message
    });
  }
});

// 5. DELETE: Remove a parcel (Tenant-Scoped + Audit Reason)
app.delete('/api/parcels/:id', requireAuth, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid parcel ID format.' });
    }

    const query = { _id: req.params.id };
    if (req.user.role !== 'super_admin') query.tenantId = req.tenantId;

    const parcel = await Parcel.findOneAndDelete(query);
    if (!parcel) {
      return res.status(404).json({ error: 'Parcel not found.' });
    }

    if (typeof logActivity === 'function') {
      await logActivity(
        'DELETE_WAYBILL',
        'Parcels',
        req.user.email || 'System',
        {
          tenantId: parcel.tenantId,
          parcelId: parcel._id,
          trackingNumber: parcel.tracking_number,
          reason: req.body?.reason || req.query?.reason || 'Not specified',
          sender: parcel.sender_name || null,
          receiver: parcel.receiver_name || null,
          origin: parcel.origin || null,
          destination: parcel.destination || null,
          totalAmount: parcel.total_amount || parcel.financials?.total_amount || null,
          statusAtDeletion: parcel.status
        }
      );
    }

    res.json({ message: 'Parcel deleted successfully.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});


// 3. ROUTES

// --- User Registration (Admin Only) ---
app.post('/register', async (req, res) => {
    try {
        const { full_name, email, password, role, station } = req.body;

        // Check if user exists
        const existingUser = await User.findOne({ email });
        if (existingUser) {
            return res.status(400).json({ message: "Email already registered" });
        }

        // Hash Password
        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(password, salt);

        const newUser = new User({
            full_name,
            email,
            password: hashedPassword,
            role,
            station
        });

        await newUser.save();

        // 🔥 AUDIT LOG
        await logActivity(
            'CREATE_USER',
            'Users',
            req.body.recorded_by || 'System', // Never trust frontend
            {
                createdUserId: newUser._id,
                fullName: newUser.full_name,
                email: newUser.email,
                role: newUser.role,
                station: newUser.station
            }
        );

        res.status(201).json({ message: "Staff member registered successfully" });

    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

async function ensureSuperAdmin() {
  const superEmail = (process.env.SUPER_ADMIN_EMAIL || 'admin@lade.ug').toLowerCase();
  const superPassword = process.env.SUPER_ADMIN_PASSWORD || 'LadeOwner@2026';

  const existing = await User.findOne({ email: superEmail });
  if (!existing) {
    const hashed = await bcrypt.hash(superPassword, 12);
    await User.create({
      full_name: 'Lade Platform Owner',
      email: superEmail,
      password: hashed,
      role: 'super_admin',
      station: 'Platform HQ',
      isActive: true,
      status: 'Active',
      recorded_by: 'SystemSeed'
    });
    console.log(`Super-Admin seeded: ${superEmail}`);
  } else if (existing.role !== 'super_admin') {
    existing.role = 'super_admin';
    await existing.save();
  }
}

mongoose.connection.once('open', () => {
  ensureSuperAdmin().catch((err) => {
    console.error('Failed to seed super_admin:', err);
  });
});



// Support both your legacy endpoint and the new multi-tenant endpoint

// 1. EDIT USER (General details)
app.put('/api/users/:id', requireAuth, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid user ID format.' });
    }
    if (!isAdminRole(req.user.role)) {
      return res.status(403).json({ error: 'Unauthorized.' });
    }

    const { full_name, email, station, role } = req.body;
    const filter = buildTenantFilter(req, { _id: req.params.id });

    const oldUser = await User.findOne(filter);
    if (!oldUser) {
      return res.status(404).json({ error: 'User not found.' });
    }

    // Prevent non-super_admin from assigning super_admin
    const nextRole = (role === 'super_admin' && req.user.role !== 'super_admin')
      ? oldUser.role
      : (role || oldUser.role);

    const normalizedEmail = email ? String(email).toLowerCase().trim() : oldUser.email;

    const updatedUser = await User.findOneAndUpdate(
      filter,
      {
        $set: {
          full_name: full_name ? String(full_name).trim() : oldUser.full_name,
          email: normalizedEmail,
          station: station ? String(station).trim() : oldUser.station,
          role: nextRole
        }
      },
      { new: true, runValidators: true }
    ).select('-password');

    if (typeof logActivity === 'function') {
      await logActivity(
        'UPDATE_USER',
        'Users',
        req.user.email || 'System',
        {
          tenantId: oldUser.tenantId || null,
          userId: updatedUser._id,
          changes: {
            full_name: { old: oldUser.full_name, new: updatedUser.full_name },
            email: { old: oldUser.email, new: updatedUser.email },
            station: { old: oldUser.station, new: updatedUser.station },
            role: { old: oldUser.role, new: updatedUser.role }
          }
        }
      );
    }

    res.status(200).json(updatedUser);
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ error: 'Email is already in use.' });
    }
    res.status(500).json({ error: 'Failed to update user.' });
  }
});

// 2. TRANSFER USER (Specific to Station)
app.patch('/api/users/:id/transfer', requireAuth, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid user ID format.' });
    }
    if (!isAdminRole(req.user.role) && req.user.role !== 'manager') {
      return res.status(403).json({ error: 'Unauthorized.' });
    }

    const { station } = req.body;
    if (!station || !String(station).trim()) {
      return res.status(400).json({ error: 'Target station is required.' });
    }

    const filter = buildTenantFilter(req, { _id: req.params.id });
    const oldUser = await User.findOne(filter);
    if (!oldUser) {
      return res.status(404).json({ error: 'User not found.' });
    }

    const nextStation = String(station).trim();
    const updatedUser = await User.findOneAndUpdate(
      filter,
      { $set: { station: nextStation } },
      { new: true, runValidators: true }
    ).select('-password');

    if (typeof logActivity === 'function') {
      await logActivity(
        'TRANSFER_USER',
        'Users',
        req.user.email || 'System',
        {
          tenantId: oldUser.tenantId || null,
          userId: updatedUser._id,
          from: oldUser.station,
          to: nextStation
        }
      );
    }

    res.status(200).json(updatedUser);
  } catch (err) {
    res.status(500).json({ error: 'Transfer failed.' });
  }
});

// 3. GET ALL USERS (Tenant-Scoped)
app.get('/users', requireAuth, async (req, res) => {
  try {
    const filter = buildTenantFilter(req);
    const users = await User.find(filter).select('-password').sort({ createdAt: -1 });
    res.json(users);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 4. DELETE USER (Admin only, Tenant-Scoped)
app.delete('/users/:id', requireAuth, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid user ID format.' });
    }
    if (!isAdminRole(req.user.role)) {
      return res.status(403).json({ error: 'Unauthorized.' });
    }

    const filter = buildTenantFilter(req, { _id: req.params.id });
    const user = await User.findOneAndDelete(filter);
    if (!user) {
      return res.status(404).json({ error: 'User not found.' });
    }

    if (typeof logActivity === 'function') {
      await logActivity(
        'DELETE_USER',
        'Users',
        req.user.email || 'System',
        {
          tenantId: user.tenantId || null,
          deletedUserId: user._id,
          fullName: user.full_name,
          email: user.email,
          role: user.role,
          station: user.station,
          previousStatus: user.status
        }
      );
    }

    res.json({ message: 'User deleted.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 5. DEACTIVATE USER (Admin only, Tenant-Scoped)
app.patch('/users/:id/deactivate', requireAuth, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid user ID format.' });
    }
    if (!isAdminRole(req.user.role)) {
      return res.status(403).json({ error: 'Unauthorized.' });
    }

    const filter = buildTenantFilter(req, { _id: req.params.id });
    const user = await User.findOneAndUpdate(
      filter,
      { $set: { isActive: false, status: 'Deactivated' } },
      { new: false }
    );
    if (!user) {
      return res.status(404).json({ error: 'User not found.' });
    }

    if (typeof logActivity === 'function') {
      await logActivity(
        'DEACTIVATE_USER',
        'Users',
        req.user.email || 'System',
        {
          tenantId: user.tenantId || null,
          affectedUserId: user._id,
          fullName: user.full_name,
          role: user.role,
          station: user.station,
          previousStatus: user.status
        }
      );
    }

    res.json({ message: 'Deactivated.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 6. REACTIVATE USER (Admin only, Tenant-Scoped)
app.patch('/users/:id/reactivate', requireAuth, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid user ID format.' });
    }
    if (!isAdminRole(req.user.role)) {
      return res.status(403).json({ error: 'Unauthorized.' });
    }

    const filter = buildTenantFilter(req, { _id: req.params.id });
    const user = await User.findOneAndUpdate(
      filter,
      { $set: { isActive: true, status: 'Active' } },
      { new: false }
    );
    if (!user) {
      return res.status(404).json({ error: 'User not found.' });
    }

    if (typeof logActivity === 'function') {
      await logActivity(
        'REACTIVATE_USER',
        'Users',
        req.user.email || 'System',
        {
          tenantId: user.tenantId || null,
          affectedUserId: user._id,
          fullName: user.full_name,
          role: user.role,
          station: user.station,
          previousStatus: user.status
        }
      );
    }

    res.json({ message: 'Reactivated.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});


function resolveTenantObjectId(req) {
  const rawTenantId =
    req.user?.role === 'super_admin' && req.query?.tenantId
      ? req.query.tenantId
      : req.tenantId;

  if (!rawTenantId) return null;
  if (rawTenantId instanceof mongoose.Types.ObjectId) return rawTenantId;
  if (mongoose.Types.ObjectId.isValid(rawTenantId)) {
    return new mongoose.Types.ObjectId(rawTenantId);
  }
  return null;
}

// 1. GET: Financial stats (Tenant-Scoped)
app.get('/api/stats/financial', requireAuth, async (req, res) => {
  try {
    const matchStage = {};

    if (req.user.role !== 'super_admin' || req.query.tenantId) {
      const tenantObjectId = resolveTenantObjectId(req);
      if (!tenantObjectId) {
        return res.status(req.user.role === 'super_admin' ? 400 : 403).json({
          error: req.user.role === 'super_admin'
            ? 'Invalid tenantId query parameter.'
            : 'Tenant context is required.'
        });
      }
      matchStage.tenantId = tenantObjectId;
    }

    const pipeline = [];
    if (Object.keys(matchStage).length > 0) {
      pipeline.push({ $match: matchStage });
    }

    pipeline.push({
      $group: {
        _id: null,
        totalRevenue: { $sum: { $ifNull: ['$amount_paid', 0] } },
        totalBalance: { $sum: { $ifNull: ['$balance', 0] } },
        countPaid: { $sum: { $cond: [{ $eq: ['$payment_status', 'Paid'] }, 1, 0] } },
        countPartial: { $sum: { $cond: [{ $eq: ['$payment_status', 'Partial'] }, 1, 0] } },
        countUnpaid: { $sum: { $cond: [{ $eq: ['$payment_status', 'Unpaid'] }, 1, 0] } },
        totalCount: { $sum: 1 }
      }
    });

    const stats = await Parcel.aggregate(pipeline);

    const result = stats[0] || {
      totalRevenue: 0,
      totalBalance: 0,
      countPaid: 0,
      countPartial: 0,
      countUnpaid: 0,
      totalCount: 0
    };

    delete result._id;
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 2. GET: Audit logs (Tenant-Scoped)
app.get('/api/audit-logs', requireAuth, async (req, res) => {
  try {
    const query = {};

    if (req.user.role !== 'super_admin' || req.query.tenantId) {
      const tenantObjectId = resolveTenantObjectId(req);
      if (!tenantObjectId) {
        return res.status(req.user.role === 'super_admin' ? 400 : 403).json({
          error: req.user.role === 'super_admin'
            ? 'Invalid tenantId query parameter.'
            : 'Tenant context is required.'
        });
      }
      // Matches logs saved with top-level tenantId or details.tenantId
      query.$or = [
        { tenantId: tenantObjectId },
        { 'details.tenantId': tenantObjectId },
        { 'details.tenantId': String(tenantObjectId) }
      ];
    }

    if (req.query.module) query.module = String(req.query.module).trim();
    if (req.query.action) query.action = String(req.query.action).trim();

    const logs = await AuditLog.find(query)
      .sort({ timestamp: -1, createdAt: -1 })
      .limit(100);

    res.json(logs);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});



const createFirstAdmin = async () => {
    try {
        // 1. Check if this specific admin already exists by email
        // We check by email because "role: admin" might find an old test user
        const userExists = await User.findOne({ email: 'richard@gmail.com' });

        if (userExists) {
            console.log('✅ Admin "richard@gmail.com" already exists. Skipping initialization.');
            return;
        }

        console.log('Creating admin user...');

        // 2. Define the plain-text password and hash it
        // This is the password you will type into the login form
        const plainPassword = 'admin'; 
        const saltRounds = 10;
        const hashedPassword = await bcrypt.hash(plainPassword, saltRounds);

        // 3. Create the new User instance
        const firstAdmin = new User({
            full_name: 'Richard Admin',
            email: 'richard@gmail.com',
            password: hashedPassword, // Storing the encrypted version
            role: 'admin',
            station: 'Kampala - Taxi Park',
            isActive: true,
            status: 'Active'
        });

        // 4. Save to MongoDB
        await firstAdmin.save();
        
        console.log('-----------------------------------------------');
        console.log('🚀 First admin user created successfully!');
        console.log('Email: richard@gmail.com');
        console.log('Password: ' + plainPassword);
        console.log('-----------------------------------------------');

    } catch (error) {
        console.error('❌ Error creating admin:', error.message);
    }
};
createFirstAdmin();
// ==========================================
// 1. MONGOOSE SCHEMA & MODEL CONFIGURATION
// ==========================================

const expenseSchema = new mongoose.Schema({
  tenantId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Tenant',
    required: true,
    index: true
  },
  expenseId: {
    type: String,
    required: true,
    trim: true,
    default: () => 'EXP-' + Math.floor(100000 + Math.random() * 900000)
  },
  date: {
    type: Date,
    required: true,
    default: Date.now
  },
  description: {
    type: String,
    required: true,
    trim: true
  },
  category: {
    type: String,
    required: true,
    enum: ['Utilities', 'Office Supplies', 'Travel & Logistics', 'Software/SaaS', 'Marketing', 'Other']
  },
  merchant: {
    type: String,
    required: true,
    trim: true
  },
  amount: {
    type: Number,
    required: true,
    min: 0
  },
  status: {
    type: String,
    required: true,
    enum: ['Pending', 'Approved', 'Rejected'],
    default: 'Pending'
  },
  recorded_by: {
    type: String,
    required: true,
    default: 'System'
  },
  loggedBy: {
    type: String,
    required: true,
    default: 'System'
  }
}, {
  timestamps: true
});

expenseSchema.index({ tenantId: 1, expenseId: 1 }, { unique: true });
expenseSchema.index({ tenantId: 1, date: -1 });

const Expense = mongoose.models.Expense || mongoose.model('Expense', expenseSchema);

function buildExpenseFilter(req, extra = {}) {
  const filter = { ...extra };
  if (req.user.role === 'super_admin') {
    if (req.query.tenantId && mongoose.Types.ObjectId.isValid(req.query.tenantId)) {
      filter.tenantId = req.tenantId ? req.query.tenantId : req.query.tenantId;
    }
  } else {
    filter.tenantId = req.tenantId;
  }
  return filter;
}

// POST /api/expenses
app.post('/api/expenses', requireAuth, async (req, res) => {
  try {
    const tenantId = req.tenantId || req.body.tenantId;
    if (!tenantId) {
      return res.status(403).json({ success: false, error: 'Tenant context is required.' });
    }

    const { date, description, category, merchant, amount, status, loggedBy } = req.body;
    const cleanAmount = Number(amount);
    if (Number.isNaN(cleanAmount) || cleanAmount < 0) {
      return res.status(400).json({ success: false, error: 'Amount must be a non-negative number.' });
    }

    const actor = req.user.email || req.user.full_name || 'System';

    const newExpense = new Expense({
      tenantId,
      date: date || Date.now(),
      description,
      category,
      merchant,
      amount: cleanAmount,
      status: status || 'Pending',
      recorded_by: actor,
      loggedBy: loggedBy || actor
    });

    const savedExpense = await newExpense.save();

    if (typeof logActivity === 'function') {
      await logActivity(
        'CREATE_EXPENSE',
        'Expenses',
        actor,
        {
          tenantId,
          expenseId: savedExpense._id,
          code: savedExpense.expenseId,
          description: savedExpense.description,
          category: savedExpense.category,
          merchant: savedExpense.merchant,
          amount: savedExpense.amount,
          status: savedExpense.status
        }
      );
    }

    res.status(201).json({ success: true, data: savedExpense });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ success: false, error: 'Duplicate expense ID for this company.' });
    }
    res.status(400).json({ success: false, error: error.message });
  }
});

// GET /api/expenses
app.get('/api/expenses', requireAuth, async (req, res) => {
  try {
    const { search } = req.query;
    const baseFilter = buildExpenseFilter(req);

    if (search) {
      const escaped = String(search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const searchRegex = new RegExp(escaped, 'i');
      baseFilter.$and = [
        {
          $or: [
            { description: searchRegex },
            { merchant: searchRegex },
            { category: searchRegex },
            { expenseId: searchRegex }
          ]
        }
      ];
    }

    const expenses = await Expense.find(baseFilter).sort({ date: -1 });
    res.status(200).json({ success: true, count: expenses.length, data: expenses });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// PUT /api/expenses/:id
app.put('/api/expenses/:id', requireAuth, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, error: 'Invalid expense ID format.' });
    }

    const filter = buildExpenseFilter(req, { _id: req.params.id });
    const oldExpense = await Expense.findOne(filter);
    if (!oldExpense) {
      return res.status(404).json({ success: false, error: 'Expense entry not found' });
    }

    const updateData = { ...req.body };
    delete updateData._id;
    delete updateData.tenantId;
    delete updateData.expenseId;

    const actor = req.user.email || req.user.full_name || 'System';
    updateData.recorded_by = actor;

    const updatedExpense = await Expense.findOneAndUpdate(
      filter,
      { $set: updateData },
      { new: true, runValidators: true }
    );

    if (typeof logActivity === 'function') {
      await logActivity(
        'UPDATE_EXPENSE',
        'Expenses',
        actor,
        {
          tenantId: oldExpense.tenantId,
          expenseId: updatedExpense._id,
          code: updatedExpense.expenseId,
          changes: {
            description: { old: oldExpense.description, new: updatedExpense.description },
            category: { old: oldExpense.category, new: updatedExpense.category },
            merchant: { old: oldExpense.merchant, new: updatedExpense.merchant },
            amount: { old: oldExpense.amount, new: updatedExpense.amount },
            status: { old: oldExpense.status, new: updatedExpense.status }
          }
        }
      );
    }

    res.status(200).json({ success: true, data: updatedExpense });
  } catch (error) {
    res.status(400).json({ success: false, error: error.message });
  }
});

// DELETE /api/expenses/:id
app.delete('/api/expenses/:id', requireAuth, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, error: 'Invalid expense ID format.' });
    }

    const filter = buildExpenseFilter(req, { _id: req.params.id });
    const deletedExpense = await Expense.findOneAndDelete(filter);

    if (!deletedExpense) {
      return res.status(404).json({ success: false, error: 'Expense entry not found' });
    }

    const actor = req.user.email || req.user.full_name || 'System';

    if (typeof logActivity === 'function') {
      await logActivity(
        'DELETE_EXPENSE',
        'Expenses',
        actor,
        {
          tenantId: deletedExpense.tenantId,
          expenseId: deletedExpense._id,
          code: deletedExpense.expenseId,
          description: deletedExpense.description,
          merchant: deletedExpense.merchant,
          amount: deletedExpense.amount
        }
      );
    }

    res.status(200).json({ success: true, message: 'Expense record removed successfully' });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});
// 4. Start Server
const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
    console.log(`🚀 Server running on port ${PORT}`);
});
