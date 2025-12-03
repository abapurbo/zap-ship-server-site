require('dotenv').config()
const express = require('express');
const cors = require('cors')
const morgan = require('morgan')
const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb');
const app = express();
const port = process.env.PORT || 3000
const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);

// MIDDELWARE
app.use(morgan('dev'))
app.use(express.json());
app.use(cors())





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
        // parcel payment details 
        app.get('/parcel/:id', async (req, res) => {
            const id = req.params.id;
            console.log('hello',id)
            const query = { _id: new ObjectId(id) };
            const parcel = await parcelsCollection.findOne(query);
            res.send(parcel);
        })
        //    payments session api
        app.post('/create-checkout-session', async (req, res) => {
            const paymentInfo = req.body;
            const amount = parseInt(paymentInfo.cost) * 100;
            const session = await stripe.checkout.sessions.create({
                line_items: [
                    {
                        price_data: {
                            currency:'usd',
                            unit_amount: amount,
                            product_data: {
                                name: `Please pay for: ${paymentInfo.parcelName}`,
                            },
                        },
                        quantity: 1,
                    },
                ],
                customer_email:paymentInfo.senderEmail,
                mode: 'payment',
                success_url: `${process.env.SITE_DOMAIN_URL}/dashboard/payment-success`,
                cancel_url: `${process.env.SITE_DOMAIN_URL}/dashboard/payment-cancelled`,
            });
            res.send({url:session.url })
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
