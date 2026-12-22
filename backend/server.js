require('dotenv').config();
const nodemailer = require('nodemailer');


const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const bcrypt = require('bcryptjs');

const app = express();

// Middleware
app.use(express.json());

app.use(cors({
    origin: '*',
    methods: ['GET', 'POST', 'PUT','PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization']
}));
// MongoDB Connection

// 1. Database Connection
// Replace the URI below with your actual MongoDB Connection String
//const MONGO_URI = "mongodb+srv://nachwerarichy:parcelsys@hotelbarsys.mjsul7b.mongodb.net/?appName=hotelbarsys";
 const MONGO_URI=  "mongodb+srv://nachwerarichard:TQ4VX7zQZIxjCVzU@novuscloud.z4w1k8c.mongodb.net/couriersystem?appName=novuscloud";
mongoose.connect(MONGO_URI)
    .then(() => console.log("✅ Connected to MongoDB"))
    .catch(err => console.error("❌ DB Connection Error:", err));

const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET || 'change-this-in-render-env';

async function requireAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

    if (!token) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const decoded = jwt.verify(token, JWT_SECRET);

    // Support both { userId / id } and { tenantId } payload shapes
    const userId = decoded.userId || decoded.id || decoded._id;
    let user = null;

    if (userId && typeof User !== 'undefined') {
      user = await User.findById(userId).select('-password').lean();
    }

    if (user && (user.isActive === false || user.status === 'Deactivated')) {
      return res.status(403).json({ error: 'Account is deactivated.' });
    }

    req.user = user || {
      _id: userId,
      email: decoded.email,
      role: decoded.role || 'standard',
      station: decoded.station
    };

    const tenantId = req.user.tenantId || decoded.tenantId || req.headers['x-tenant-id'] || null;

    if (tenantId && typeof Tenant !== 'undefined') {
      const tenant = await Tenant.findById(tenantId).lean();
      if (tenant && (tenant.isActive === false || tenant.status === 'Suspended')) {
        return res.status(403).json({ error: 'Company account is suspended.' });
      }
      req.tenant = tenant || null;
    }

    req.tenantId = tenantId;
    next();
  } catch (err) {
    const isExpired = err.name === 'TokenExpiredError';
    return res.status(401).json({
      error: isExpired ? 'Session expired. Please sign in again.' : 'Invalid authentication token.'
    });
  }
}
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


// Schema Definition
const BookingSchema = new mongoose.Schema({
    fullName: { type: String, required: true },
    phone: { type: String, required: true },
    idNumber: String,
    origin: { 
        type: String, 
        enum: ['Mbale', 'Kampala', 'Jinja', 'Iganga', 'Mukono'],
        required: true 
    },
    destination: { 
        type: String, 
        enum: ['Mbale', 'Kampala', 'Jinja', 'Iganga', 'Mukono'],
        required: true 
    },
    departureTime: { 
        type: String, 
        enum: ['3:00am', '6:00am', '10:00am', '2:00pm', '6:00pm', '10:00pm'],
        required: true 
    },
    amountPaid: { type: Number, required: true },
    paymentMethod: { 
        type: String, 
        enum: ['cash', 'Airtel Pay', 'MTN Momo', 'Bank'],
        default: 'cash' 
    },
        recorded_by: { type: String, default: 'System' },

    status: { 
        type: String, 
        enum: ['Booked', 'Travelled', 'Cancelled', 'No Show'],
        default: 'Booked' 
    }
}, { timestamps: true });   // 👈 THIS enables createdAt & updatedAt

const Booking = mongoose.model('Booking', BookingSchema);


const auditLogSchema = new mongoose.Schema({
    action: { type: String, required: true }, // e.g., 'CREATE_PARCEL', 'DELETE_USER'
    module: { type: String, required: true }, // e.g., 'Parcels', 'Users', 'Bookings'
    performed_by: { type: String, required: true }, // User email or Name
    details: { type: mongoose.Schema.Types.Mixed }, // Flexible object for IDs or changes

    timestamp: { type: Date, default: Date.now }
});

const AuditLog = mongoose.model('AuditLog', auditLogSchema);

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

// --- ROUTES ---
app.get('/api/bookings/today', async (req, res) => {
    const start = new Date();
    start.setHours(0,0,0,0);

    const end = new Date();
    end.setHours(23,59,59,999);

    const bookings = await Booking.find({
        createdAt: {
            $gte: start,
            $lte: end
        }
    });

    res.json(bookings);
});

// CREATE
app.post('/api/bookings', async (req, res) => {
    try {
        const newBooking = new Booking(req.body);
        await newBooking.save();

        // 🔥 AUDIT LOG
        await logActivity(
            'CREATE_BOOKING',
            'Bookings',
            req.body.recorded_by || 'Unknown User',
            {
                bookingId: newBooking._id,
                origin: newBooking.origin,
                destination: newBooking.destination,
                amountPaid: newBooking.amountPaid
            }
        );

        res.status(201).json(newBooking);

    } catch (err) {
        res.status(400).send(err);
    }
});


// READ (All)
app.get('/api/bookings', async (req, res) => {
    const bookings = await Booking.find();
    res.json(bookings);
});

// UPDATE
app.put('/api/bookings/:id', async (req, res) => {
    try {
        const updated = await Booking.findByIdAndUpdate(
            req.params.id,
            req.body,
            { new: true }
        );

        if (!updated) {
            return res.status(404).json({ message: "Booking not found" });
        }

        // 🔥 AUDIT LOG
        await logActivity(
            'UPDATE_BOOKING',
            'Bookings',
            req.body.recorded_by || 'Unknown User',
            {
                bookingId: updated._id,
                updatedFields: req.body
            }
        );

        res.json(updated);

    } catch (err) {
        res.status(400).send(err);
    }
});


// DELETE
app.delete('/api/bookings/:id', async (req, res) => {
    try {
        const booking = await Booking.findById(req.params.id);

        if (!booking) {
            return res.status(404).json({ message: "Booking not found" });
        }

        await Booking.findByIdAndDelete(req.params.id);

        // 🔥 AUDIT LOG
        await logActivity(
            'DELETE_BOOKING',
            'Bookings',
            booking.recorded_by || 'Unknown User',
            {
                bookingId: booking._id,
                origin: booking.origin,
                destination: booking.destination,
                amountPaid: booking.amountPaid
            }
        );

        res.json({ message: "Deleted successfully" });

    } catch (err) {
        res.status(500).json({ message: err.message });
    }
});

// backend/routes/bookings.js (or server.js)
app.get('/api/bookings/:id', async (req, res) => {
    try {
        const booking = await Booking.findById(req.params.id);
        if (!booking) return res.status(404).json({ message: "Not found" });
        res.json(booking);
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
app.post('/login', async (req, res) => {
    try {
        const { email, password } = req.body;

        // LOG 1: Check what the frontend is actually sending
        console.log("--- Login Attempt ---");
        console.log("Email received:", email);
        console.log("Password provided:", password ? "[EXISTS]" : "[EMPTY]");

        // 1. Find user
        const user = await User.findOne({ email });
        if (!user) {
            console.warn(`Login Fail: User with email ${email} not found.`);
            return res.status(404).json({ message: "User not found" });
        }

        // 2. Verify Password
        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) {
            console.warn(`Login Fail: Password mismatch for ${email}`);
            // This is likely your 400 error cause
            return res.status(400).json({ message: "Invalid credentials" });
        }

        // 3. LOG SUCCESSFUL LOGIN
        console.log(`Login Success: ${user.full_name} (${user.email})`);
        
        await logActivity(
            'LOGIN',
            'Authentication',
            req.body.recorded_by || 'System',
            {
                email: user.email,
                role: user.role,
                station: user.station
            }
        );

        // 4. Return user data (excluding password)
        const { password: _, ...userData } = user._doc;
        res.json(userData);

    } catch (err) {
        // LOG 2: Catch technical crashes (DB connection, bcrypt errors, etc.)
        console.error("CRITICAL LOGIN ERROR:", err);
        res.status(500).json({ error: err.message });
    }
});

function isAdminRole(role) {
  return ['admin', 'tenant_admin', 'super_admin'].includes(role);
}

function buildTenantFilter(req, extra = {}) {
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

app.get('/api/stats/financial', async (req, res) => {
    try {
        const stats = await Parcel.aggregate([
            {
                $group: {
                    _id: null,
                    totalRevenue: { $sum: "$amount_paid" },
                    totalBalance: { $sum: "$balance" },
                    countPaid: { $sum: { $cond: [{ $eq: ["$payment_status", "Paid"] }, 1, 0] } },
                    countPartial: { $sum: { $cond: [{ $eq: ["$payment_status", "Partial"] }, 1, 0] } },
                    countUnpaid: { $sum: { $cond: [{ $eq: ["$payment_status", "Unpaid"] }, 1, 0] } },
                    totalCount: { $sum: 1 }
                }
            }
        ]);

        const result = stats[0] || { totalRevenue: 0, totalBalance: 0, countPaid: 0, countPartial: 0, countUnpaid: 0, totalCount: 0 };
        res.json(result);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/audit-logs', async (req, res) => {
    try {
        const logs = await AuditLog.find().sort({ timestamp: -1 }).limit(100);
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
    expenseId: { 
        type: String, 
        required: true, 
        unique: true,
        default: () => "EXP-" + Math.floor(100000 + Math.random() * 900000)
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
        required: true 
    },
    loggedBy: { 
        type: String, 
        required: true 
    }
}, { 
    timestamps: true // Automatically tracks createdAt and updatedAt
});

const Expense = mongoose.model('Expense', expenseSchema);


// ==========================================
// 2. EXPRESS API ROUTES
// ==========================================

/**
 * @route   POST /api/expenses
 * @desc    Log a brand new expense item
 */
app.post('/api/expenses', async (req, res) => {
    try {
        const { date, description, category, merchant, amount, status, loggedBy } = req.body;
        
        // Ensure amount is handled as a proper number
        const cleanAmount = Number(amount) || 0;

        const newExpense = new Expense({
            date,
            description,
            category,
            merchant,
            amount: cleanAmount,
            status,
            loggedBy
        });

        const savedExpense = await newExpense.save();

        // Target active user if auth middleware exists, fallback safely
        const actor = req.body.recorded_by || 'System';

        // 🔥 AUDIT LOG
        await logActivity(
            'CREATE_EXPENSE',
            'Expenses',
            actor,
            {
                expenseId: savedExpense._id,
                description: savedExpense.description,
                category: savedExpense.category,
                merchant: savedExpense.merchant,
                amount: savedExpense.amount,
                status: savedExpense.status
            }
        );

        res.status(201).json({ success: true, data: savedExpense });
    } catch (error) {
        res.status(400).json({ success: false, error: error.message });
    }
});

/**
 * @route   GET /api/expenses
 * @desc    Fetch all logged expenses (supports basic search query matching)
 */
app.get('/api/expenses', async (req, res) => {
    try {
        const { search } = req.query;
        let queryCondition = {};

        // If frontend passes a search term, filter across description, merchant, or category
        if (search) {
            const searchRegex = new RegExp(search, 'i');
            queryCondition = {
                $or: [
                    { description: searchRegex },
                    { merchant: searchRegex },
                    { category: searchRegex }
                ]
            };
        }

        const expenses = await Expense.find(queryCondition).sort({ date: -1 });
        res.status(200).json({ success: true, count: expenses.length, data: expenses });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

/**
 * @route   PUT /api/expenses/:id
 * @desc    Update status or values of an existing expense document by MongoDB Object ID
 */
app.put('/api/expenses/:id', async (req, res) => {
    try {
        // 1️⃣ Find the item first to preserve the old record for comparison
        const oldExpense = await Expense.findById(req.params.id);
        if (!oldExpense) {
            return res.status(404).json({ success: false, error: "Expense entry not found" });
        }

        // 2️⃣ Perform update
        const updatedExpense = await Expense.findByIdAndUpdate(
            req.params.id, 
            req.body, 
            { new: true, runValidators: true }
        );

        const actor = req.body.recorded_by || updatedExpense.recorded_by || 'System';

        // 3️⃣ 🔥 AUDIT LOG (Saves differential changes)
        await logActivity(
            'UPDATE_EXPENSE',
            'Expenses',
            actor,
            {
                expenseId: updatedExpense._id,
                changes: {
                    description: { old: oldExpense.description, new: updatedExpense.description },
                    category: { old: oldExpense.category, new: updatedExpense.category },
                    merchant: { old: oldExpense.merchant, new: updatedExpense.merchant },
                    amount: { old: oldExpense.amount, new: updatedExpense.amount },
                    status: { old: oldExpense.status, new: updatedExpense.status }
                }
            }
        );

        res.status(200).json({ success: true, data: updatedExpense });
    } catch (error) {
        res.status(400).json({ success: false, error: error.message });
    }
});

/**
 * @route   DELETE /api/expenses/:id
 * @desc    Remove an expense transaction log completely
 */
app.delete('/api/expenses/:id', async (req, res) => {
    try {
        // Find and delete in a single round-trip
        const deletedExpense = await Expense.findByIdAndDelete(req.params.id);

        if (!deletedExpense) {
            return res.status(404).json({ success: false, error: "Expense entry not found" });
        }

        const actor = req.user?.full_name || deletedExpense.loggedBy || 'System';

        // 🔥 AUDIT LOG
        await logActivity(
            'DELETE_EXPENSE',
            'Expenses',
            actor,
            {
                expenseId: deletedExpense._id,
                description: deletedExpense.description,
                merchant: deletedExpense.merchant,
                amount: deletedExpense.amount
            }
        );

        res.status(200).json({ success: true, message: "Expense record removed successfully" });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// 4. Start Server
const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
    console.log(`🚀 Server running on port ${PORT}`);
});
