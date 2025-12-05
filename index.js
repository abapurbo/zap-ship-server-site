require('dotenv').config()
const express = require('express');
const cors = require('cors')
const morgan = require('morgan')
const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb');
const app = express();
const admin = require("firebase-admin");
const port = process.env.PORT || 3000
const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
// this crypto genrate tracking id
const crypto = require("crypto");
function generateTrackingId() {
    const prefix = "PRCL"; // your brand prefix
    const date = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    const random = crypto.randomBytes(3).toString("hex").toUpperCase();

    return `${prefix}-${date}-${random}`;
}

// MIDDELWARE
app.use(morgan('dev'))
app.use(express.json());
app.use(cors())

// firebase admin sdk initialize
const serviceAccount = require("./firebase_admin_key.json");

admin.initializeApp({
    credential: admin.credential.cert(serviceAccount)
});



// this is firebase admin sdk verification
const verifyFBToken = async (req, res, next) => {
    const authorization = req.headers.authorization;
    if (!authorization) {
        return res.status(401).send({ error: true, message: "Unauthorized access" });
    }
    try {
        const token = authorization.split(' ')[1];
        if (!token) {
            return res.status(401).send({ error: true, message: "Unauthorized access" });
        }
        const decoded = await admin.auth().verifyIdToken(token);
        req.decoded_email = decoded.email;
        next();
    }
    catch (error) {
        return res.status(401).send({ error: true, message: "Unauthorized access" });
    }
}




const uri = `mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASS}@cluster0.p9igsxk.mongodb.net/?appName=Cluster0`;

// Create a MongoClient with a MongoClientOptions object to set the Stable API version
const client = new MongoClient(uri, {
    serverApi: {
        version: ServerApiVersion.v1,
        strict: true,
        deprecationErrors: true,
    }
});

async function run() {
    try {
        // Connect the client to the server	(optional starting in v4.7)
        await client.connect();

        // this is a database  collections
        const DB = client.db('zap_ship_db');
        const parcelsCollection = DB.collection('parcels');
        const paymentsCollection = DB.collection('payments');
        const usersCollection = DB.collection('users');
        const ridersCollection = DB.collection('riders');

        // this method get single user information
        app.post('/users', async (req, res) => {
            const user = req.body;
            user.role = 'user';
            user.createdAt = new Date();
            const email = user.email;
            const userExist = await usersCollection.findOne({ email: email });
            if (userExist) {
                return res.send({ message: 'User already exists' })
            }
            const result = await usersCollection.insertOne(user);
            res.send(result);

        })
        // riders related apis
        app.get('/riders', async (req, res) => {
            const query = {}
            if (req.query.status) {
                query.status = req.query.status;
            }
            const cursor = ridersCollection.find(query)
            const result = await cursor.toArray();
            res.send(result);
        })

        // insett rider information;
        app.post('/riders', async (req, res) => {
            const rider = req.body;
            rider.status = 'pending';
            rider.createdAt = new Date();
            const result = await ridersCollection.insertOne(rider);
            res.send(result);
        })



        // parcel payment details 
        app.get('/parcel/:id', async (req, res) => {
            const id = req.params.id;
            console.log('hello', id)
            const query = { _id: new ObjectId(id) };
            const parcel = await parcelsCollection.findOne(query);
            res.send(parcel);
        })
        // create checkout session
        app.post('/create-checkout-session', async (req, res) => {
            const paymentInfo = req.body;
            const amount = parseInt(paymentInfo.cost) * 100;
            const session = await stripe.checkout.sessions.create({
                line_items: [
                    {
                        price_data: {
                            currency: 'usd',
                            unit_amount: amount,
                            product_data: {
                                name: `Please pay for: ${paymentInfo.parcelName}`,
                            },
                        },
                        quantity: 1,
                    },
                ],
                customer_email: paymentInfo.senderEmail,
                mode: 'payment',
                metadata: {
                    parcelId: paymentInfo.parcelId,
                },
                success_url: `${process.env.SITE_DOMAIN_URL}/dashboard/payment-success?session_id={CHECKOUT_SESSION_ID}`,
                cancel_url: `${process.env.SITE_DOMAIN_URL}/dashboard/payment-cancelled`,
            });
            res.send({ url: session.url })
        })

        // payment success
        app.patch('/payment-success', async (req, res) => {
            const sesssionId = req.query.session_id;
            const session = await stripe.checkout.sessions.retrieve(sesssionId);
            const trackingId = generateTrackingId();
            if (session.payment_status === 'paid') {
                const id = session.metadata.parcelId;
                const query = { _id: new ObjectId(id) };
                const update = {
                    $set: {
                        paymentStatus: 'paid',
                        trackingId: trackingId
                    }
                }
                const transactionId = session.payment_intent;
                const newQuery = { transactionId: transactionId };
                const alreadyPaid = await paymentsCollection.findOne(newQuery);
                if (alreadyPaid) {
                    {
                        return res.send({ message: 'Payment already processed', success: true, trackingId: alreadyPaid.trackingId, transactionId: alreadyPaid.transactionId })
                    }
                }

                const result = await parcelsCollection.updateOne(query, update);
                const payment = {
                    amount: session.amount_total / 100,
                    currency: session.currency,
                    customerEmail: session.customer_email,
                    parcelId: session.metadata.parcelId,
                    transactionId: session.payment_intent,
                    parcelName: session.metadata.parcelName,
                    paymentStatus: session.payment_status,
                    paidAt: new Date(),
                    trackingId: trackingId,
                }
                if (session.payment_status === 'paid') {
                    const resultPayment = await paymentsCollection.insertOne(payment);
                    res.send({ success: true, modifyParcel: result, trackingId: trackingId, paymentInfo: resultPayment, transactionId: session.payment_intent });
                }

            }
            res.send({ success: false })
        })
        // payment history
        app.get('/payments', async (req, res) => {
            const email = req.query.email;
            let query = {};
            if (email) {
                query.customerEmail = email;
            }
            const cursor = paymentsCollection.find(query);
            const result = await cursor.toArray();
            res.send(result)
        })
        //this method delete a parcels information from database;
        app.delete('/parcels/:id', async (req, res) => {
            const id = req.params.id;
            const query = { _id: new ObjectId(id) };
            const result = await parcelsCollection.deleteOne(query);
            res.send(result);

        })

        //this method return data in client site 
        app.get('/parcels', async (req, res) => {
            const query = {};
            const { email } = req.query
            // if your query and  database create user email same then return collection ;
            if (email) {
                query.senderEmail = email;
            }
            const cursor = parcelsCollection.find(query);
            const result = await cursor.toArray();
            res.send(result)

        })

        //this method create a parcels information and added in database
        app.post('/parcels', async (req, res) => {
            const parcel = req.body;
            const result = await parcelsCollection.insertOne(parcel);
            res.send(result)
        })




        //Send a ping to confirm a successful connection
        await client.db("admin").command({ ping: 1 });
        console.log("Pinged your deployment. You successfully connected to MongoDB!");
    } finally {
        // Ensures that the client will close when you finish/error
        // await client.close();
    }
}
run().catch(console.dir);

// this is a default responsive server site
app.get('/', (req, res) => {
    res.send('Zap ship server site runing...')
})

app.listen(port, () => {
    console.log('Zap ship server site is runing....')
})
